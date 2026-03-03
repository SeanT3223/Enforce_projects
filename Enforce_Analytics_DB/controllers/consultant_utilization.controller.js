const pool = require('../config/db.config');

/**
 * Calculate consultant utilization metrics for a given quarter
 * GET /api/consultant-utilization?year=2025&quarter=Q3
 */
exports.getConsultantUtilization = async (req, res) => {
  try {
    const { year, quarter, month, startDate: customStartDate, endDate: customEndDate } = req.query;

    if (!year) {
      return res.status(400).json({ error: 'Year parameter is required' });
    }

    // Determine date range based on parameters
    let dateRange;

    if (customStartDate && customEndDate) {
      // Custom date range (for week selection)
      dateRange = { start: customStartDate, end: customEndDate };
      console.log(`📅 Using custom date range: ${customStartDate} to ${customEndDate}`);
    } else if (month) {
      // Month selection
      const monthNum = parseInt(month);
      const lastDay = new Date(year, monthNum, 0).getDate();
      dateRange = {
        start: `${year}-${month}-01`,
        end: `${year}-${month}-${String(lastDay).padStart(2, '0')}`
      };
      console.log(`📅 Using month range: ${dateRange.start} to ${dateRange.end}`);
    } else if (quarter) {
      // Quarter selection
      const quarterRanges = {
        Q1: { start: `${year}-01-01`, end: `${year}-03-31` },
        Q2: { start: `${year}-04-01`, end: `${year}-06-30` },
        Q3: { start: `${year}-07-01`, end: `${year}-09-30` },
        Q4: { start: `${year}-10-01`, end: `${year}-12-31` }
      };
      dateRange = quarterRanges[quarter];
      if (!dateRange) {
        return res.status(400).json({ error: 'Invalid quarter. Use Q1, Q2, Q3, or Q4' });
      }
    } else {
      return res.status(400).json({ error: 'Quarter or month parameter is required' });
    }

    let { start: startDate, end: endDate } = dateRange;

    // Only count up to yesterday's date if we're currently in this period
    // (People typically haven't entered time for today yet)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const periodStart = new Date(startDate);
    const periodEnd = new Date(endDate);
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setHours(0, 0, 0, 0);

    // Only adjust end date if today is WITHIN the period
    if (today >= periodStart && today <= periodEnd) {
      endDate = yesterday.toISOString().split('T')[0];
      console.log(`📅 Date range: ${startDate} to ${endDate} (adjusted to yesterday because we're in the period)`);
    } else {
      console.log(`📅 Date range: ${startDate} to ${endDate}`);
    }

    const periodLabel = month ? `Month ${month} ${year}` : quarter || 'custom period';
    console.log(`📊 Calculating consultant utilization for ${periodLabel}`);

    // 1. Get all active consultants from Consultant_Activity table
    console.log('👥 Fetching active consultants from Consultant_Activity...');
    console.log(`🔍 Query parameters: startDate=${startDate}, endDate=${endDate}`);

    // First, let's check if there are ANY time entries in this date range
    const [timeEntryCheck] = await pool.query(`
      SELECT COUNT(*) as count, MIN(date_performed) as min_date, MAX(date_performed) as max_date
      FROM Mavenlink_Time_Entries
      WHERE date_performed BETWEEN ? AND ?
      AND deleted_at IS NULL
    `, [startDate, endDate]);
    console.log(`🔍 Time entries in range: ${timeEntryCheck[0].count} entries, date range: ${timeEntryCheck[0].min_date} to ${timeEntryCheck[0].max_date}`);

    // Check active consultants
    const [activeConsultantsCheck] = await pool.query(`
      SELECT COUNT(*) as count
      FROM Consultant_Activity
      WHERE is_active = 1
    `);
    console.log(`🔍 Active consultants in Consultant_Activity: ${activeConsultantsCheck[0].count}`);

    // Check sample consultant names from both tables
    const [sampleCA] = await pool.query(`
      SELECT consultant_name FROM Consultant_Activity WHERE is_active = 1 LIMIT 5
    `);
    const [sampleMTE] = await pool.query(`
      SELECT DISTINCT user_name FROM Mavenlink_Time_Entries WHERE date_performed BETWEEN ? AND ? LIMIT 5
    `, [startDate, endDate]);
    console.log(`🔍 Sample consultant names from Consultant_Activity:`, sampleCA.map(c => c.consultant_name));
    console.log(`🔍 Sample user names from Mavenlink_Time_Entries in range:`, sampleMTE.map(c => c.user_name));

    const [consultants] = await pool.query(`
      SELECT DISTINCT ca.consultant_name as consultant
      FROM Consultant_Activity ca
      INNER JOIN Mavenlink_Time_Entries mte ON ca.consultant_name = mte.user_name
      WHERE ca.is_active = 1
      AND mte.date_performed BETWEEN ? AND ?
      AND ca.consultant_name IS NOT NULL
      AND ca.consultant_name != ''
      ORDER BY ca.consultant_name
    `, [startDate, endDate]);

    console.log(`✅ Found ${consultants.length} consultants with time entries in this period`);

    // 2. Get company holidays in the quarter
    console.log('🎉 Fetching holidays...');
    const [holidays] = await pool.query(`
      SELECT holiday_date, hours_off
      FROM Company_Holidays
      WHERE holiday_date BETWEEN ? AND ?
    `, [startDate, endDate]);

    const holidayDates = new Set(
      holidays.map(h => new Date(h.holiday_date).toISOString().split('T')[0])
    );
    const totalHolidayHours = holidays.reduce((sum, h) => sum + parseFloat(h.hours_off || 0), 0);
    console.log(`✅ Found ${holidays.length} holidays (${totalHolidayHours}h total)`);

    // 3. Calculate working days in quarter (weekdays excluding holidays)
    const workingDays = calculateWorkingDays(startDate, endDate, holidayDates);
    console.log(`✅ Working days in quarter: ${workingDays}`);

    // 4. Process each consultant
    console.log('🔄 Processing consultant data...');
    const consultantData = await Promise.all(consultants.map(async (c) => {
      const consultant = c.consultant;

      // Get all time entries for this consultant in the quarter
      // Include workspace_id to properly identify PTO entries
      const [timeEntries] = await pool.query(`
        SELECT
          date_performed,
          hours,
          billable,
          project_name,
          workspace_id
        FROM Mavenlink_Time_Entries
        WHERE user_name = ?
        AND date_performed >= ?
        AND date_performed <= ?
        ORDER BY date_performed
      `, [consultant, startDate, endDate]);

      // Aggregate by day
      const dailyData = {};
      timeEntries.forEach(entry => {
        // Use date_performed directly as string to avoid timezone shifts
        let date = entry.date_performed;

        // If it's a datetime, extract just the date part
        if (typeof date === 'object' && date instanceof Date) {
          // MySQL returns datetime as Date object - get local date string
          const year = date.getFullYear();
          const month = String(date.getMonth() + 1).padStart(2, '0');
          const day = String(date.getDate()).padStart(2, '0');
          date = `${year}-${month}-${day}`;
        } else if (typeof date === 'string' && date.includes('T')) {
          // If it's ISO string with time, just take date part
          date = date.split('T')[0];
        }

        if (!dailyData[date]) {
          dailyData[date] = { billable: 0, pto: 0, total: 0, nonBillable: 0 };
        }

        const hours = parseFloat(entry.hours || 0);
        dailyData[date].total += hours;

        if (entry.billable === 'Yes') {
          dailyData[date].billable += hours;
        } else if (entry.workspace_id === '18443015' || (entry.project_name && entry.project_name.includes('[PTO]'))) {
          // PTO workspace ID is 18443015, or project name contains [PTO]
          // This catches both "[PTO]" and "[PTO]&[ETO]" variants
          dailyData[date].pto += hours;
        } else {
          dailyData[date].nonBillable += hours;
        }
      });

      // Generate all dates in range to calculate available hours correctly
      const allDates = [];
      const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
      const [endYear, endMonth, endDay] = endDate.split('-').map(Number);
      const currentDate = new Date(startYear, startMonth - 1, startDay);
      const finalDate = new Date(endYear, endMonth - 1, endDay);

      while (currentDate <= finalDate) {
        const year = currentDate.getFullYear();
        const month = String(currentDate.getMonth() + 1).padStart(2, '0');
        const day = String(currentDate.getDate()).padStart(2, '0');
        const dateStr = `${year}-${month}-${day}`;

        allDates.push(dateStr);

        currentDate.setDate(currentDate.getDate() + 1);
      }

      // Calculate metrics by processing all dates (including days with no entries)
      let totalBillableHours = 0;
      let totalPTOHours = 0;
      let totalHoursWorked = 0;
      let totalAvailableHours = 0;
      let actualWorkingDays = 0;

      allDates.forEach(date => {
        // Check if this is a weekend
        const [year, month, day] = date.split('-').map(Number);
        const localDate = new Date(year, month - 1, day);
        const dayOfWeek = localDate.getDay();
        const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

        // Check if this is a holiday
        const isHoliday = holidayDates.has(date);

        // Get the day's data (or default to zeros if no entries)
        const dayData = dailyData[date] || { billable: 0, pto: 0, total: 0, nonBillable: 0 };

        // Calculate daily available hours: 8 hours per working day, minus PTO for that day
        // BUT if consultant logged 0 hours total (no billable, no non-billable, no PTO), then 0 available
        // This accounts for contractors who don't get PTO but take unpaid time off
        let dailyAvailable = 0;
        if (!isWeekend && !isHoliday) {
          // It's a working day
          if (dayData.total > 0) {
            // Consultant logged some hours, so day is available (minus PTO)
            dailyAvailable = 8 - dayData.pto;
            actualWorkingDays++;
          } else {
            // Consultant logged 0 hours, so 0 available (unpaid time off)
            dailyAvailable = 0;
          }
        }

        totalBillableHours += dayData.billable;
        totalPTOHours += dayData.pto;
        totalHoursWorked += dayData.total;
        totalAvailableHours += dailyAvailable;
      });

      // Calculate non-billable hours (excluding PTO)
      const nonBillableHours = totalHoursWorked - totalBillableHours - totalPTOHours;

      // Calculate billable percentage: billable hours / available hours
      const billablePercentage = totalAvailableHours > 0
        ? (totalBillableHours / totalAvailableHours) * 100
        : 0;

      // Debug logging for Rayven Perkins
      if (consultant === 'Rayven Perkins') {
        console.log(`\n=== DEBUG: ${consultant} ===`);
        console.log(`Date range: ${startDate} to ${endDate}`);
        console.log(`Total time entries from DB: ${timeEntries.length}`);
        console.log(`Total dates processed: ${allDates.length}`);
        console.log(`Working days counted: ${actualWorkingDays}`);
        console.log(`Billable Hours: ${totalBillableHours.toFixed(1)}h`);
        console.log(`PTO Hours: ${totalPTOHours.toFixed(1)}h`);
        console.log(`Total Hours: ${totalHoursWorked.toFixed(1)}h`);
        console.log(`Available Hours: ${totalAvailableHours.toFixed(1)}h`);
        console.log(`Billable %: ${billablePercentage.toFixed(1)}%`);
        console.log(`Formula: ${totalBillableHours.toFixed(1)} / ${totalAvailableHours.toFixed(1)} = ${billablePercentage.toFixed(1)}%`);

        // Show daily breakdown
        console.log(`\nDaily breakdown with billable hours:`);
        Object.keys(dailyData).sort().forEach(date => {
          const day = dailyData[date];
          if (day.billable > 0) {
            console.log(`  ${date}: ${day.billable.toFixed(1)}h billable`);
          }
        });
      }

      return {
        consultant,
        billableHours: Math.round(totalBillableHours * 10) / 10,
        ptoHours: Math.round(totalPTOHours * 10) / 10,
        totalHoursWorked: Math.round(totalHoursWorked * 10) / 10,
        nonBillableHours: Math.round(nonBillableHours * 10) / 10,
        availableHours: Math.round(totalAvailableHours * 10) / 10,
        workingDays: actualWorkingDays,
        billablePercentage: Math.round(billablePercentage * 10) / 10
      };
    }));

    // Sort by billable percentage descending
    consultantData.sort((a, b) => b.billablePercentage - a.billablePercentage);

    console.log(`✅ Processed ${consultantData.length} consultants`);

    res.json({
      success: true,
      year,
      quarter,
      dateRange,
      workingDays,
      totalHolidayHours,
      consultants: consultantData
    });

  } catch (error) {
    console.error('❌ Error calculating consultant utilization:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to calculate consultant utilization',
      details: error.message
    });
  }
};

/**
 * Helper: Calculate working days (weekdays excluding holidays)
 * Only counts days from Oct 1, 2025 onwards
 */
function calculateWorkingDays(startDate, endDate, holidayDates) {
  let workingDays = 0;

  // Parse dates as local dates to avoid timezone issues
  const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
  const [endYear, endMonth, endDay] = endDate.split('-').map(Number);

  const start = new Date(startYear, startMonth - 1, startDay);
  const end = new Date(endYear, endMonth - 1, endDay);
  const trackingStart = new Date(2025, 9, 1); // Oct 1, 2025 (month is 0-indexed)

  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    // Format as YYYY-MM-DD
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const dateStr = `${year}-${month}-${day}`;
    const dayOfWeek = d.getDay();

    // Skip dates before tracking started, weekends, and holidays
    if (d >= trackingStart && dayOfWeek !== 0 && dayOfWeek !== 6 && !holidayDates.has(dateStr)) {
      workingDays++;
    }
  }

  return workingDays;
}

/**
 * Get detailed utilization breakdown for a specific consultant
 * GET /api/consultant-utilization/details/:name?year=2025&quarter=Q3
 */
exports.getConsultantUtilizationDetails = async (req, res) => {
  try {
    const { name } = req.params;
    const { year, quarter, month, startDate: customStartDate, endDate: customEndDate } = req.query;

    if (!name || !year) {
      return res.status(400).json({ error: 'Name and year parameters are required' });
    }

    // Determine date range based on parameters
    let dateRange;
    let periodLabel;

    if (customStartDate && customEndDate) {
      // Custom date range (for week selection)
      dateRange = { start: customStartDate, end: customEndDate };
      periodLabel = `${customStartDate} to ${customEndDate}`;
      console.log(`📊 Getting detailed utilization for ${name} - Week ${periodLabel}`);
    } else if (month) {
      // Month selection
      const monthNum = parseInt(month);
      const lastDay = new Date(year, monthNum, 0).getDate();
      dateRange = {
        start: `${year}-${month}-01`,
        end: `${year}-${month}-${String(lastDay).padStart(2, '0')}`
      };
      periodLabel = `Month ${month} ${year}`;
      console.log(`📊 Getting detailed utilization for ${name} - ${periodLabel}`);
    } else if (quarter) {
      // Quarter selection
      const quarterRanges = {
        Q1: { start: `${year}-01-01`, end: `${year}-03-31` },
        Q2: { start: `${year}-04-01`, end: `${year}-06-30` },
        Q3: { start: `${year}-07-01`, end: `${year}-09-30` },
        Q4: { start: `${year}-10-01`, end: `${year}-12-31` }
      };
      dateRange = quarterRanges[quarter];
      if (!dateRange) {
        return res.status(400).json({ error: 'Invalid quarter. Use Q1, Q2, Q3, or Q4' });
      }
      periodLabel = `${year} ${quarter}`;
      console.log(`📊 Getting detailed utilization for ${name} - ${periodLabel}`);
    } else {
      return res.status(400).json({ error: 'Quarter, month, or custom date range is required' });
    }

    let { start: startDate, end: endDate } = dateRange;

    // Only count up to yesterday's date if we're currently in this period
    // (People typically haven't entered time for today yet)
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);

    const periodStart = new Date(startDate);
    const periodEnd = new Date(endDate);
    periodStart.setHours(0, 0, 0, 0);
    periodEnd.setHours(0, 0, 0, 0);

    // Only adjust end date if today is WITHIN the period
    if (today >= periodStart && today <= periodEnd) {
      endDate = yesterday.toISOString().split('T')[0];
    }

    // Get company holidays
    const [holidays] = await pool.query(`
      SELECT holiday_date, hours_off, holiday_name
      FROM Company_Holidays
      WHERE holiday_date BETWEEN ? AND ?
    `, [startDate, endDate]);

    const holidayDates = new Set(
      holidays.map(h => new Date(h.holiday_date).toISOString().split('T')[0])
    );

    // Get all time entries for this consultant
    // Include workspace_id to properly identify PTO entries
    const [timeEntries] = await pool.query(`
      SELECT
        date_performed,
        hours,
        billable,
        project_name,
        workspace_id,
        notes
      FROM Mavenlink_Time_Entries
      WHERE user_name = ?
      AND date_performed >= ?
      AND date_performed <= ?
      ORDER BY date_performed
    `, [name, startDate, endDate]);

    // Group by date and collect PTO entries separately
    const dailyBreakdown = {};
    const ptoEntries = []; // Collect all PTO entries for display
    timeEntries.forEach(entry => {
      // Use date_performed directly as string (YYYY-MM-DD format from MySQL)
      // Don't convert to Date object to avoid timezone shifts
      let date = entry.date_performed;

      // If it's a datetime, extract just the date part
      if (typeof date === 'object' && date instanceof Date) {
        // MySQL returns datetime as Date object - get local date string
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        date = `${year}-${month}-${day}`;
      } else if (typeof date === 'string' && date.includes('T')) {
        // If it's ISO string with time, just take date part
        date = date.split('T')[0];
      }

      if (!dailyBreakdown[date]) {
        dailyBreakdown[date] = {
          date,
          billable: 0,
          nonBillable: 0,
          pto: 0,
          total: 0,
          entries: []
        };
      }

      const hours = parseFloat(entry.hours || 0);
      dailyBreakdown[date].total += hours;

      const entryData = {
        hours,
        billable: entry.billable === 'Yes',
        project: entry.project_name,
        notes: entry.notes
      };

      const isPTO = entry.workspace_id === '18443015' || (entry.project_name && entry.project_name.includes('[PTO]'));

      if (entry.billable === 'Yes') {
        dailyBreakdown[date].billable += hours;
      } else if (isPTO) {
        // PTO workspace ID is 18443015, or project name contains [PTO]
        // This catches both "[PTO]" and "[PTO]&[ETO]" variants
        dailyBreakdown[date].pto += hours;
        // Collect PTO entry for separate display
        ptoEntries.push({
          date,
          hours,
          project: entry.project_name,
          notes: entry.notes
        });
      } else {
        dailyBreakdown[date].nonBillable += hours;
      }

      dailyBreakdown[date].entries.push(entryData);
    });

    // Calculate daily metrics
    let totalBillableHours = 0;
    let totalNonBillableHours = 0;
    let totalPTOHours = 0;
    let totalHoursWorked = 0;
    let totalAvailableHours = 0;

    // Generate all dates in the range (so we can show days with 0 hours)
    // Parse dates as local dates to avoid timezone issues
    const allDates = [];
    const [startYear, startMonth, startDay] = startDate.split('-').map(Number);
    const [endYear, endMonth, endDay] = endDate.split('-').map(Number);
    const currentDate = new Date(startYear, startMonth - 1, startDay);
    const finalDate = new Date(endYear, endMonth - 1, endDay);

    while (currentDate <= finalDate) {
      const year = currentDate.getFullYear();
      const month = String(currentDate.getMonth() + 1).padStart(2, '0');
      const day = String(currentDate.getDate()).padStart(2, '0');
      const dateStr = `${year}-${month}-${day}`;

      allDates.push(dateStr);

      currentDate.setDate(currentDate.getDate() + 1);
    }

    const dailyDetails = [];
    allDates.forEach(date => {
      // Get the day's data (or default to zeros if no entries)
      const day = dailyBreakdown[date] || {
        billable: 0,
        nonBillable: 0,
        pto: 0,
        total: 0,
        entries: []
      };

      const isWeekend = isWeekendDate(date);
      const holiday = holidays.find(h => {
        const [y, m, d] = h.holiday_date.toISOString().split('T')[0].split('-');
        return `${y}-${m}-${d}` === date;
      });

      // Calculate daily available hours: 8 hours per working day, minus PTO for that day
      // BUT if consultant logged 0 hours total (no billable, no non-billable, no PTO), then 0 available
      // This accounts for contractors who don't get PTO but take unpaid time off
      let dailyAvailable = 0;
      if (!isWeekend && !holiday) {
        // It's a working day in the quarter
        if (day.total > 0) {
          // Consultant logged some hours, so day is available (minus PTO)
          dailyAvailable = 8 - day.pto;
        } else {
          // Consultant logged 0 hours, so 0 available (unpaid time off)
          dailyAvailable = 0;
        }
      }

      totalBillableHours += day.billable;
      totalNonBillableHours += day.nonBillable;
      totalPTOHours += day.pto;
      totalHoursWorked += day.total;
      totalAvailableHours += dailyAvailable;

      // Parse date as local date to avoid timezone issues
      const [year, month, dayNum] = date.split('-');
      const localDate = new Date(year, month - 1, dayNum);

      dailyDetails.push({
        date,
        dayOfWeek: localDate.toLocaleDateString('en-US', { weekday: 'long' }),
        isWeekend,
        isHoliday: !!holiday,
        holidayName: holiday ? holiday.holiday_name : null,
        billableHours: Math.round(day.billable * 10) / 10,
        nonBillableHours: Math.round(day.nonBillable * 10) / 10,
        ptoHours: Math.round(day.pto * 10) / 10,
        totalHours: Math.round(day.total * 10) / 10,
        dailyAvailableHours: Math.round(dailyAvailable * 10) / 10,
        dailyBillablePercentage: dailyAvailable > 0 ? Math.round((day.billable / dailyAvailable) * 1000) / 10 : 0,
        entries: day.entries
      });
    });

    const workingDays = calculateWorkingDays(startDate, endDate, holidayDates);
    const billablePercentage = totalAvailableHours > 0
      ? (totalBillableHours / totalAvailableHours) * 100
      : 0;

    // Debug logging for Rayven Perkins
    if (name === 'Rayven Perkins') {
      console.log(`\n=== DETAILED ENDPOINT DEBUG: ${name} ===`);
      console.log(`Date range: ${startDate} to ${endDate}`);
      console.log(`Total time entries from DB: ${timeEntries.length}`);
      console.log(`Total dates in breakdown: ${dailyDetails.length}`);
      console.log(`Working days: ${workingDays}`);
      console.log(`Billable Hours: ${totalBillableHours.toFixed(1)}h`);
      console.log(`PTO Hours: ${totalPTOHours.toFixed(1)}h`);
      console.log(`Total Hours: ${totalHoursWorked.toFixed(1)}h`);
      console.log(`Available Hours: ${totalAvailableHours.toFixed(1)}h`);
      console.log(`Billable %: ${billablePercentage.toFixed(1)}%`);
    }

    res.json({
      success: true,
      consultant: name,
      year,
      quarter,
      dateRange,
      summary: {
        totalBillableHours: Math.round(totalBillableHours * 10) / 10,
        totalNonBillableHours: Math.round(totalNonBillableHours * 10) / 10,
        totalPTOHours: Math.round(totalPTOHours * 10) / 10,
        totalHoursWorked: Math.round(totalHoursWorked * 10) / 10,
        totalAvailableHours: Math.round(totalAvailableHours * 10) / 10,
        workingDays,
        billablePercentage: Math.round(billablePercentage * 10) / 10
      },
      holidays: holidays.map(h => ({
        date: new Date(h.holiday_date).toISOString().split('T')[0],
        name: h.holiday_name,
        hoursOff: h.hours_off
      })),
      ptoEntries: ptoEntries.sort((a, b) => a.date.localeCompare(b.date)),
      dailyBreakdown: dailyDetails
    });

  } catch (error) {
    console.error('❌ Error getting utilization details:', error);
    res.status(500).json({
      success: false,
      error: 'Failed to get utilization details',
      details: error.message
    });
  }
};

/**
 * Helper: Check if date is a weekend
 */
function isWeekendDate(dateStr) {
  // Parse as local date to avoid timezone shifts
  const [year, month, day] = dateStr.split('-');
  const date = new Date(year, month - 1, day);
  const dayOfWeek = date.getDay();
  return dayOfWeek === 0 || dayOfWeek === 6;
}
