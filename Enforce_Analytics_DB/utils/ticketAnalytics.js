/**
 * Calculate accurate weekly open ticket counts for historical tracking
 * 
 * Logic:
 * - A ticket is "open during a week" if:
 *   1. It was created before or during that week (Created_at <= week_end)
 *   2. AND it was either never closed OR closed after that week (Updated_at > week_end OR Status != 'Closed')
 */

/**
 * Match Mavenlink time entries to tickets and calculate accurate hours
 * 
 * @param {Array} timeEntries - Array of Mavenlink_Time_Entries records
 * @param {Array} tickets - Array of ticket records
 * @param {string} companyFilter - Optional company/client filter
 * @returns {Object} Map of ticket IDs to their associated time entries and total hours
 */
function matchTimeEntriesToTickets(timeEntries, tickets, companyFilter = null) {
  const ticketHoursMap = new Map();
  const unmatchedEntries = [];
  
  // Create a map of ticket IDs for faster lookup
  const ticketMap = new Map();
  tickets.forEach(ticket => {
    if (ticket.Ticket_id) {
      ticketMap.set(ticket.Ticket_id.toString(), ticket);
    }
  });
  
  timeEntries.forEach(entry => {
    // Skip entries without notes or date_performed
    if (!entry.notes || !entry.date_performed) {
      unmatchedEntries.push({...entry, reason: 'Missing notes or date_performed'});
      return;
    }
    
    // Search for ticket ID patterns anywhere in the notes field
    const notesStr = entry.notes.toString();
    const ticketIdMatches = notesStr.match(/\b\d{4,6}\b/g); // Match 4-6 digit numbers (ticket IDs)
    
    if (!ticketIdMatches || ticketIdMatches.length === 0) {
      unmatchedEntries.push({...entry, reason: 'No ticket ID pattern found in notes'});
      return;
    }
    
    // Try each potential ticket ID found in the notes
    let foundMatch = false;
    for (const potentialTicketId of ticketIdMatches) {
      // Apply company filter if specified
      if (companyFilter && entry.company && entry.company !== companyFilter) {
        continue; // Try next ticket ID
      }
      
      // Find matching ticket
      const matchingTicket = ticketMap.get(potentialTicketId);
      
      if (matchingTicket) {
        // Initialize ticket hours data if not exists
        if (!ticketHoursMap.has(potentialTicketId)) {
          ticketHoursMap.set(potentialTicketId, {
            ticket: matchingTicket,
            timeEntries: [],
            totalHours: 0
          });
        }
        
        const ticketHours = ticketHoursMap.get(potentialTicketId);
        const hours = parseFloat(entry.hours) || 0;
        
        ticketHours.timeEntries.push({
          ...entry,
          hours: hours,
          date_performed: new Date(entry.date_performed),
          matchedTicketId: potentialTicketId // Track which ID was matched
        });
        ticketHours.totalHours += hours;
        foundMatch = true;
        break; // Found a match, stop trying other IDs
      }
    }
    
    // If no match found with any ticket ID
    if (!foundMatch) {
      const attemptedIds = ticketIdMatches.join(', ');
      unmatchedEntries.push({...entry, reason: `No ticket found for any ID: ${attemptedIds}`});
    }
  });
  
  return {
    ticketHoursMap,
    unmatchedEntries,
    matchedCount: ticketHoursMap.size,
    totalTimeEntries: timeEntries.length
  };
}

/**
 * Calculate hours for a specific time period using time entries
 * 
 * @param {Map} ticketHoursMap - Map from matchTimeEntriesToTickets
 * @param {Date} periodStart - Start of time period
 * @param {Date} periodEnd - End of time period
 * @param {string} agentFilter - Optional agent filter
 * @returns {Object} Hours summary for the period
 */
function calculateHoursForPeriod(ticketHoursMap, periodStart, periodEnd, agentFilter = null) {
  let totalHours = 0;
  let ticketCount = 0;
  const ticketsWithHours = [];
  
  ticketHoursMap.forEach((ticketData, ticketId) => {
    const ticket = ticketData.ticket;
    
    // Apply agent filter if specified
    if (agentFilter && ticket.Agent !== agentFilter) {
      return;
    }
    
    let ticketHoursInPeriod = 0;
    const entriesInPeriod = [];
    
    ticketData.timeEntries.forEach(entry => {
      const entryDate = entry.date_performed;
      
      // Check if time entry falls within the period
      if (entryDate >= periodStart && entryDate <= periodEnd) {
        ticketHoursInPeriod += entry.hours;
        entriesInPeriod.push(entry);
      }
    });
    
    if (ticketHoursInPeriod > 0) {
      totalHours += ticketHoursInPeriod;
      ticketCount++;
      ticketsWithHours.push({
        ticketId,
        ticket,
        hours: ticketHoursInPeriod,
        entries: entriesInPeriod
      });
    }
  });
  
  return {
    totalHours: Math.round(totalHours * 100) / 100,
    ticketCount,
    averageHoursPerTicket: ticketCount > 0 ? Math.round((totalHours / ticketCount) * 100) / 100 : 0,
    ticketsWithHours
  };
}

function calculateWeeklyOpenTickets(allTickets, weeksToAnalyze = 4) {
  const weeks = [];
  
  // Use local machine time
  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  
  // Generate week ranges (most recent first) - Monday to Sunday weeks
  for (let i = weeksToAnalyze - 1; i >= 0; i--) {
    // Calculate the most recent Sunday (end of current week) using local time
    const currentSunday = new Date(todayLocal);
    const todayDayOfWeek = todayLocal.getDay(); // 0 = Sunday, 1 = Monday, 2 = Tuesday, etc.
    const daysUntilSunday = todayDayOfWeek === 0 ? 0 : (7 - todayDayOfWeek); // Days until next Sunday
    currentSunday.setDate(todayLocal.getDate() + daysUntilSunday); // Go to Sunday of current week
    
    // Calculate the Sunday for the week we want (i weeks ago)
    const weekEnd = new Date(currentSunday);
    weekEnd.setDate(currentSunday.getDate() - (i * 7));
    weekEnd.setHours(23, 59, 59, 999); // End of day
    
    // Calculate Monday of that week (6 days before Sunday)
    const weekStart = new Date(weekEnd);
    weekStart.setDate(weekEnd.getDate() - 6);
    weekStart.setHours(0, 0, 0, 0); // Start of day
    
    // Check if this week includes today (current week) using local time
    const isCurrentWeek = todayLocal >= weekStart && todayLocal <= weekEnd;
    
    weeks.push({
      week: `Week ${weeksToAnalyze - i}`,
      weekStart: weekStart,
      weekEnd: weekEnd,
      weekStartStr: weekStart.toISOString().split('T')[0],
      weekEndStr: weekEnd.toISOString().split('T')[0],
      openTickets: 0,
      ticketDetails: [], // For debugging
      isCurrentWeek: isCurrentWeek
    });
  }
  
  // For each week, count tickets that were open during that week
  weeks.forEach(weekData => {
    let openCount = 0;
    let closedDuringWeek = 0;
    let createdDuringWeek = 0;
    
    allTickets.forEach(ticket => {
      // Parse dates safely
      const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
      const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
      
      // Skip tickets without creation date
      if (!createdAt || isNaN(createdAt.getTime())) return;
      
      // Check if ticket was created before or during this week
      const wasCreatedByWeekEnd = createdAt <= weekData.weekEnd;
      
      if (!wasCreatedByWeekEnd) return; // Ticket didn't exist during this week
      
      // Check if ticket was still open during this week
      let wasOpenDuringWeek = false;
      
      if (ticket.Status === 'Closed' && updatedAt && !isNaN(updatedAt.getTime())) {
        // Ticket is closed - check if it was closed AFTER this week
        wasOpenDuringWeek = updatedAt > weekData.weekEnd;
        if (!wasOpenDuringWeek && updatedAt >= weekData.weekStart && updatedAt <= weekData.weekEnd) {
          closedDuringWeek++;
        }
      } else {
        // Ticket is not closed or no valid close date - assume it was open
        wasOpenDuringWeek = true;
      }
      
      if (wasOpenDuringWeek) {
        openCount++;
        
        // Track if ticket was created during this week (for new tickets metric)
        if (createdAt >= weekData.weekStart && createdAt <= weekData.weekEnd) {
          createdDuringWeek++;
        }
        
        // Store details for debugging (limit to prevent memory issues)
        if (weekData.ticketDetails.length < 5) {
          weekData.ticketDetails.push({
            id: ticket.Ticket_id,
            agent: ticket.Agent,
            status: ticket.Status,
            created: ticket.Created_at,
            updated: ticket.Updated_at,
            wasCreatedThisWeek: createdAt >= weekData.weekStart && createdAt <= weekData.weekEnd
          });
        }
      }
    });
    
    weekData.openTickets = openCount;
    weekData.closedDuringWeek = closedDuringWeek;
    weekData.createdDuringWeek = createdDuringWeek;
  });
  
  return weeks;
}

/**
 * Calculate consultant-specific weekly metrics
 */
function calculateConsultantWeeklyMetrics(allTickets, consultantName, weeksToAnalyze = 4) {
  // Filter tickets for specific consultant
  const consultantTickets = allTickets.filter(ticket => 
    ticket.Agent && ticket.Agent.trim() === consultantName.trim()
  );
  
  return calculateWeeklyOpenTickets(consultantTickets, weeksToAnalyze);
}

/**
 * Get summary stats for the weekly analysis
 */
function getWeeklySummary(weeklyData) {
  const totalWeeks = weeklyData.length;
  if (totalWeeks === 0) return null;
  
  const avgOpen = weeklyData.reduce((sum, week) => sum + week.openTickets, 0) / totalWeeks;
  const totalClosed = weeklyData.reduce((sum, week) => sum + (week.closedDuringWeek || 0), 0);
  const totalCreated = weeklyData.reduce((sum, week) => sum + (week.createdDuringWeek || 0), 0);
  
  const trend = totalWeeks >= 2 ? 
    weeklyData[totalWeeks - 1].openTickets - weeklyData[0].openTickets : 0;
  
  return {
    averageOpenTickets: Math.round(avgOpen * 10) / 10,
    totalTicketsClosed: totalClosed,
    totalTicketsCreated: totalCreated,
    trendChange: trend,
    trendDirection: trend > 0 ? 'increasing' : trend < 0 ? 'decreasing' : 'stable',
    weeks: weeklyData.map(w => ({
      week: w.week,
      period: `${w.weekStartStr} to ${w.weekEndStr}`,
      openTickets: w.openTickets,
      closed: w.closedDuringWeek || 0,
      created: w.createdDuringWeek || 0
    }))
  };
}

/**
 * Enhanced version that calculates hours logged per week using Mavenlink time entries
 * 
 * @param {Array} allTickets - All tickets data
 * @param {Array} timeEntries - Mavenlink time entries data
 * @param {number} weeksToAnalyze - Number of weeks to analyze
 * @param {string} companyFilter - Optional company filter
 * @param {string} agentFilter - Optional agent filter
 */
function calculateWeeklyOpenTicketsWithHours(allTickets, timeEntries = [], weeksToAnalyze = 4, companyFilter = null, agentFilter = null) {
  const weeklyData = calculateWeeklyOpenTickets(allTickets, weeksToAnalyze);
  
  // Match time entries to tickets if provided
  let ticketHoursMap = new Map();
  if (timeEntries && timeEntries.length > 0) {
    const matchResult = matchTimeEntriesToTickets(timeEntries, allTickets, companyFilter);
    ticketHoursMap = matchResult.ticketHoursMap;
  }
  
  // Add hours calculation for each week
  weeklyData.forEach(weekData => {
    if (timeEntries && timeEntries.length > 0) {
      // Use Mavenlink time entries for hours calculation
      const hoursData = calculateHoursForPeriod(ticketHoursMap, weekData.weekStart, weekData.weekEnd, agentFilter);
      weekData.hoursLogged = hoursData.totalHours;
      weekData.hoursTicketCount = hoursData.ticketCount;
      weekData.averageHoursPerTicket = hoursData.averageHoursPerTicket;
    } else {
      // Fallback to old method using ticket.Actual_hours
      let totalHours = 0;
      
      allTickets.forEach(ticket => {
        // Apply agent filter if specified
        if (agentFilter && ticket.Agent !== agentFilter) return;
        
        const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
        const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
        
        if (!createdAt || isNaN(createdAt.getTime())) return;
        
        // Check if this ticket had activity during this week
        let hadActivityThisWeek = false;
        
        // Activity = created during week OR closed during week
        if (createdAt >= weekData.weekStart && createdAt <= weekData.weekEnd) {
          hadActivityThisWeek = true;
        } else if (ticket.Status === 'Closed' && updatedAt && 
                  updatedAt >= weekData.weekStart && updatedAt <= weekData.weekEnd) {
          hadActivityThisWeek = true;
        }
        
        if (hadActivityThisWeek) {
          const hours = parseFloat(ticket.Actual_hours) || 0;
          totalHours += hours;
        }
      });
      
      weekData.hoursLogged = Math.round(totalHours * 100) / 100;
    }
  });
  
  return weeklyData;
}

/**
 * Calculate daily ticket metrics with weekend handling options using Mavenlink time entries
 * @param {Array} allTickets - All tickets data
 * @param {Array} timeEntries - Mavenlink time entries data  
 * @param {number} daysToAnalyze - Number of days to analyze (default 30)
 * @param {string} weekendMode - 'exclude' or 'include' weekends
 * @param {string} companyFilter - Optional company filter
 * @param {string} agentFilter - Optional agent filter
 */
function calculateDailyTicketMetrics(allTickets, timeEntries = [], daysToAnalyze = 30, weekendMode = 'include', companyFilter = null, agentFilter = null) {
  const days = [];
  
  // Use local machine time
  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  
  // Debug: Log what we think today is in local time
  
  // Generate day ranges (most recent first) using local time
  for (let i = daysToAnalyze - 1; i >= 0; i--) {
    const dayDate = new Date(todayLocal);
    dayDate.setDate(todayLocal.getDate() - i);
    
    const dayStart = new Date(dayDate);
    dayStart.setHours(0, 0, 0, 0);
    
    const dayEnd = new Date(dayDate);
    dayEnd.setHours(23, 59, 59, 999);
    
    const dayOfWeek = dayDate.getDay(); // 0 = Sunday, 6 = Saturday
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const isToday = dayDate.toDateString() === todayLocal.toDateString();
    
    // Debug: Log the first few days we're processing
    if (i >= daysToAnalyze - 5) {
    }
    
    // Skip weekends if exclude mode
    if (weekendMode === 'exclude' && isWeekend) {
      continue;
    }
    
    days.push({
      date: dayDate,
      dateStr: dayDate.toISOString().split('T')[0],
      dayStart: dayStart,
      dayEnd: dayEnd,
      dayOfWeek: dayOfWeek,
      dayName: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dayOfWeek],
      isWeekend: isWeekend,
      isToday: isToday,
      openTickets: 0,
      closedTickets: 0,
      createdTickets: 0,
      hoursLogged: 0
    });
  }
  
  // Match time entries to tickets if provided
  let ticketHoursMap = new Map();
  if (timeEntries && timeEntries.length > 0) {
    const matchResult = matchTimeEntriesToTickets(timeEntries, allTickets, companyFilter);
    ticketHoursMap = matchResult.ticketHoursMap;
  }
  
  // Calculate ticket counts for each day
  days.forEach(dayData => {
    let openCount = 0;
    let closedCount = 0;
    let createdCount = 0;
    let totalHours = 0;
    
    allTickets.forEach(ticket => {
      // Apply agent filter if specified
      if (agentFilter && ticket.Agent !== agentFilter) return;
      
      const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
      const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
      
      if (!createdAt || isNaN(createdAt.getTime())) return;
      
      // Count tickets created on this day
      if (createdAt >= dayData.dayStart && createdAt <= dayData.dayEnd) {
        createdCount++;
      }
      
      // Count tickets closed on this day
      if (ticket.Status === 'Closed' && updatedAt && 
          updatedAt >= dayData.dayStart && updatedAt <= dayData.dayEnd) {
        closedCount++;
      }
      
      // Count tickets that were open during this day
      const wasCreatedByDayEnd = createdAt <= dayData.dayEnd;
      if (!wasCreatedByDayEnd) return;
      
      let wasOpenDuringDay = false;
      if (ticket.Status === 'Closed' && updatedAt && !isNaN(updatedAt.getTime())) {
        wasOpenDuringDay = updatedAt > dayData.dayEnd;
      } else {
        wasOpenDuringDay = true;
      }
      
      if (wasOpenDuringDay) {
        openCount++;
      }
    });
    
    // Calculate hours using time entries if available
    if (timeEntries && timeEntries.length > 0) {
      const hoursData = calculateHoursForPeriod(ticketHoursMap, dayData.dayStart, dayData.dayEnd, agentFilter);
      dayData.hoursLogged = hoursData.totalHours;
      dayData.hoursTicketCount = hoursData.ticketCount;
      dayData.averageHoursPerTicket = hoursData.averageHoursPerTicket;
    } else {
      // Fallback to old method
      allTickets.forEach(ticket => {
        if (agentFilter && ticket.Agent !== agentFilter) return;
        
        const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
        const hours = parseFloat(ticket.Actual_hours) || 0;
        
        if (createdAt && createdAt >= dayData.dayStart && createdAt <= dayData.dayEnd) {
          totalHours += hours;
        }
      });
      dayData.hoursLogged = Math.round(totalHours * 100) / 100;
    }
    
    dayData.openTickets = openCount;
    dayData.closedTickets = closedCount;
    dayData.createdTickets = createdCount;
  });
  
  return days;
}

/**
 * Get summary stats for daily analysis
 */
function getDailySummary(dailyData) {
  const totalDays = dailyData.length;
  if (totalDays === 0) return null;
  
  const totals = dailyData.reduce((acc, day) => ({
    openTickets: acc.openTickets + day.openTickets,
    closedTickets: acc.closedTickets + day.closedTickets,
    createdTickets: acc.createdTickets + day.createdTickets,
    hoursLogged: acc.hoursLogged + day.hoursLogged
  }), { openTickets: 0, closedTickets: 0, createdTickets: 0, hoursLogged: 0 });
  
  const avgOpen = totals.openTickets / totalDays;
  const avgClosed = totals.closedTickets / totalDays;
  const avgHours = totals.hoursLogged / totalDays;
  
  return {
    totalDays: totalDays,
    averageOpenTickets: Math.round(avgOpen * 10) / 10,
    averageClosedTickets: Math.round(avgClosed * 10) / 10,
    averageHoursPerDay: Math.round(avgHours * 10) / 10,
    totalTicketsClosed: totals.closedTickets,
    totalTicketsCreated: totals.createdTickets,
    totalHoursLogged: Math.round(totals.hoursLogged * 10) / 10,
    efficiency: totals.closedTickets > 0 ? Math.round((totals.hoursLogged / totals.closedTickets) * 10) / 10 : 0
  };
}

/**
 * Calculate agent efficiency metrics based on tickets closed vs hours logged
 * 
 * @param {Array} tickets - Ticket data filtered by agent
 * @param {Array} timeEntries - Time entry data
 * @param {Date} periodStart - Start of analysis period  
 * @param {Date} periodEnd - End of analysis period
 * @param {string} agentName - Agent name for filtering
 * @returns {Object} Efficiency metrics
 */
function calculateAgentEfficiency(tickets, timeEntries, periodStart, periodEnd, agentName) {
  // Filter tickets for the agent
  const agentTickets = tickets.filter(ticket => 
    ticket.Agent && ticket.Agent.trim() === agentName.trim()
  );
  
  // Count tickets closed in the period
  let ticketsClosed = 0;
  let ticketsWorked = 0;
  
  agentTickets.forEach(ticket => {
    const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
    const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
    
    // Count closed tickets in period
    if (ticket.Status === 'Closed' && updatedAt && 
        updatedAt >= periodStart && updatedAt <= periodEnd) {
      ticketsClosed++;
    }
    
    // Count tickets that had any activity (created or updated) in period
    if ((createdAt && createdAt >= periodStart && createdAt <= periodEnd) ||
        (updatedAt && updatedAt >= periodStart && updatedAt <= periodEnd)) {
      ticketsWorked++;
    }
  });
  
  // Get hours from time entries
  const matchResult = matchTimeEntriesToTickets(timeEntries, agentTickets);
  const hoursData = calculateHoursForPeriod(matchResult.ticketHoursMap, periodStart, periodEnd, agentName);
  
  return {
    agentName,
    periodStart: periodStart.toISOString().split('T')[0],
    periodEnd: periodEnd.toISOString().split('T')[0],
    ticketsClosed,
    ticketsWorked,
    hoursLogged: hoursData.totalHours,
    ticketsWithHours: hoursData.ticketCount,
    averageHoursPerTicket: hoursData.averageHoursPerTicket,
    averageHoursPerClosedTicket: ticketsClosed > 0 ? Math.round((hoursData.totalHours / ticketsClosed) * 100) / 100 : 0,
    closureRate: ticketsWorked > 0 ? Math.round((ticketsClosed / ticketsWorked) * 1000) / 10 : 0, // percentage
    efficiency: hoursData.totalHours > 0 ? Math.round((ticketsClosed / hoursData.totalHours) * 100) / 100 : 0 // tickets per hour
  };
}

/**
 * Calculate consultant-specific metrics with efficiency data
 * 
 * @param {Array} tickets - All tickets
 * @param {Array} timeEntries - All time entries
 * @param {string} consultantName - Consultant/agent name
 * @param {number} weeksToAnalyze - Number of weeks to analyze
 * @returns {Object} Consultant performance summary with efficiency
 */
function calculateConsultantPerformanceWithEfficiency(tickets, timeEntries, consultantName, weeksToAnalyze = 4) {
  const weeklyMetrics = calculateConsultantWeeklyMetrics(tickets, consultantName, weeksToAnalyze);
  const weeklyHours = calculateWeeklyOpenTicketsWithHours(tickets, timeEntries, weeksToAnalyze, null, consultantName);
  
  // Calculate period start and end dates
  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  
  const periodEnd = new Date(todayLocal);
  const periodStart = new Date(todayLocal);
  periodStart.setDate(todayLocal.getDate() - (weeksToAnalyze * 7));
  
  const efficiency = calculateAgentEfficiency(tickets, timeEntries, periodStart, periodEnd, consultantName);
  
  return {
    consultant: consultantName,
    period: `${periodStart.toISOString().split('T')[0]} to ${periodEnd.toISOString().split('T')[0]}`,
    weeklyMetrics,
    weeklyHours,
    efficiency,
    summary: getWeeklySummary(weeklyMetrics)
  };
}

/**
 * Debug function to show exactly where YOUR_DB_USER's performance numbers come from
 * This function traces every single calculation step and data source
 * 
 * @param {Array} tickets - All tickets data
 * @param {Array} timeEntries - All time entries data  
 * @param {string} agentName - Agent name to analyze
 * @param {number} daysBack - How many days back to analyze (default 30)
 * @returns {Object} Detailed breakdown of data used in calculations
 */
function generateAgentDataExample(tickets, timeEntries, agentName, daysBack = 30) {
  console.log(`\n🔍 === DEBUGGING ${agentName.toUpperCase()} PERFORMANCE CALCULATIONS ===`);
  
  // Show sample data structures first
  console.log(`\n📊 DATA STRUCTURE ANALYSIS:`);
  if (tickets && tickets.length > 0) {
    console.log(`   Sample ticket columns:`, Object.keys(tickets[0]));
    console.log(`   Sample ticket:`, JSON.stringify(tickets[0], null, 2));
  }
  if (timeEntries && timeEntries.length > 0) {
    console.log(`   Sample time entry columns:`, Object.keys(timeEntries[0]));
    console.log(`   Sample time entry:`, JSON.stringify(timeEntries[0], null, 2));
  }
  
  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  
  const periodEnd = new Date(todayLocal);
  periodEnd.setHours(23, 59, 59, 999);
  const periodStart = new Date(todayLocal);
  periodStart.setDate(todayLocal.getDate() - daysBack);
  periodStart.setHours(0, 0, 0, 0);
  
  console.log(`\n📅 ANALYSIS PERIOD:`);
  console.log(`   From: ${periodStart.toISOString()}`);
  console.log(`   To: ${periodEnd.toISOString()}`);
  
  // 1. Find agent's tickets with detailed filtering
  console.log(`\n🎫 STEP 1: FINDING AGENT TICKETS`);
  console.log(`   Looking for Agent field matching: "${agentName}"`);
  
  const agentTickets = [];
  let totalTicketsChecked = 0;
  
  tickets.forEach(ticket => {
    totalTicketsChecked++;
    const ticketAgent = ticket.Agent ? ticket.Agent.trim() : '';
    const targetAgent = agentName.trim();
    
    if (ticketAgent === targetAgent) {
      agentTickets.push(ticket);
      if (agentTickets.length <= 5) {
        console.log(`   ✅ MATCH: Ticket ${ticket.Ticket_id}, Agent="${ticketAgent}"`);
        console.log(`       Status: ${ticket.Status}`);
        console.log(`       Created: ${ticket.Created_at}`);
        console.log(`       Updated: ${ticket.Updated_at}`);
        console.log(`       Actual_hours: ${ticket.Actual_hours}`);
      }
    }
  });
  
  console.log(`   📈 RESULT: Found ${agentTickets.length} tickets for ${agentName} out of ${totalTicketsChecked} total tickets`);
  
  // 2. Time Entry Matching with detailed debugging
  console.log(`\n⏰ STEP 2: MATCHING TIME ENTRIES TO TICKETS`);
  console.log(`   Total time entries to process: ${timeEntries.length}`);
  
  // Show what we're looking for in ticket IDs
  const agentTicketIds = agentTickets.map(t => t.Ticket_id).slice(0, 10);
  console.log(`   Agent ticket IDs (first 10): ${agentTicketIds.join(', ')}`);
  
  const matchResult = matchTimeEntriesToTickets(timeEntries, agentTickets);
  
  console.log(`   📊 MATCHING RESULTS:`);
  console.log(`   ✅ Matched: ${matchResult.matchedCount} tickets have time entries`);
  console.log(`   ❌ Unmatched: ${matchResult.unmatchedEntries.length} time entries didn't match`);
  
  // Show detailed matching for first few tickets
  let debugCount = 0;
  matchResult.ticketHoursMap.forEach((ticketData, ticketId) => {
    if (debugCount < 3) {
      console.log(`\n   🎫 TICKET ${ticketId} DETAILED BREAKDOWN:`);
      console.log(`      Total time entries: ${ticketData.timeEntries.length}`);
      console.log(`      Total hours: ${ticketData.totalHours}`);
      
      ticketData.timeEntries.forEach(entry => {
        const dateStr = entry.date_performed ? new Date(entry.date_performed).toISOString().split('T')[0] : 'NO DATE';
        console.log(`        📝 Entry: ${dateStr} | ${entry.hours}h | Notes: "${entry.notes ? entry.notes.substring(0, 30) : 'NO NOTES'}"`);
      });
      debugCount++;
    }
  });
  
  // Show why entries didn't match
  if (matchResult.unmatchedEntries.length > 0) {
    console.log(`\n   ❌ WHY ENTRIES DIDN'T MATCH (first 5):`);
    matchResult.unmatchedEntries.slice(0, 5).forEach(entry => {
      const notesPreview = entry.notes ? entry.notes.toString().substring(0, 50) : 'NO NOTES';
      const dateStr = entry.date_performed ? new Date(entry.date_performed).toISOString().split('T')[0] : 'NO DATE';
      const ticketIdMatches = entry.notes ? entry.notes.toString().match(/\b\d{4,6}\b/g) : null;
      const foundIds = ticketIdMatches ? ticketIdMatches.join(', ') : 'none';
      console.log(`      Entry: ${dateStr} | ${entry.hours}h | Notes: "${notesPreview}..." | Found IDs: ${foundIds} | Reason: ${entry.reason}`);
    });
  }
  
  // 3. Calculate hours for the analysis period
  console.log(`\n⏱️ STEP 3: CALCULATING HOURS FOR ANALYSIS PERIOD`);
  const hoursData = calculateHoursForPeriod(matchResult.ticketHoursMap, periodStart, periodEnd, agentName);
  
  console.log(`   📊 PERIOD HOURS SUMMARY:`);
  console.log(`   📈 Total hours logged: ${hoursData.totalHours}`);
  console.log(`   🎫 Tickets with hours in period: ${hoursData.ticketCount}`);
  console.log(`   ⚡ Average hours per ticket: ${hoursData.averageHoursPerTicket}`);
  
  console.log(`\n   🔍 DETAILED BREAKDOWN - TICKETS WITH HOURS IN PERIOD:`);
  hoursData.ticketsWithHours.forEach(item => {
    console.log(`     🎫 Ticket ${item.ticketId}: ${item.hours} hours from ${item.entries.length} time entries`);
    item.entries.forEach(entry => {
      const inPeriod = entry.date_performed >= periodStart && entry.date_performed <= periodEnd ? '✅' : '❌';
      console.log(`        ${inPeriod} ${new Date(entry.date_performed).toISOString().split('T')[0]}: ${entry.hours} hours`);
    });
  });
  
  // 4. Analyze ticket statuses for the period
  console.log(`\n📋 STEP 4: TICKET STATUS ANALYSIS FOR PERIOD`);
  let ticketsClosed = 0;
  let ticketsWorked = 0;
  let currentlyOpen = 0;
  
  console.log(`   🔍 ANALYZING EACH TICKET:`);
  agentTickets.forEach((ticket, index) => {
    if (index < 15) { // Show first 15 tickets in detail
      const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
      const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
      
      let closedInPeriod = false;
      let workedInPeriod = false;
      let isCurrentlyOpen = ticket.Status !== 'Closed';
      
      // Count closed tickets in period
      if (ticket.Status === 'Closed' && updatedAt && 
          updatedAt >= periodStart && updatedAt <= periodEnd) {
        ticketsClosed++;
        closedInPeriod = true;
      }
      
      // Count tickets that had any activity in period
      if ((createdAt && createdAt >= periodStart && createdAt <= periodEnd) ||
          (updatedAt && updatedAt >= periodStart && updatedAt <= periodEnd)) {
        ticketsWorked++;
        workedInPeriod = true;
      }
      
      if (isCurrentlyOpen) currentlyOpen++;
      
      console.log(`     🎫 ${ticket.Ticket_id}: Status="${ticket.Status}" | Closed in period: ${closedInPeriod ? '✅' : '❌'} | Worked in period: ${workedInPeriod ? '✅' : '❌'}`);
      console.log(`         Created: ${ticket.Created_at || 'NULL'} | Updated: ${ticket.Updated_at || 'NULL'}`);
    } else {
      // Just count the remaining tickets
      const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
      const createdAt = ticket.Created_at ? new Date(ticket.Created_at) : null;
      
      if (ticket.Status === 'Closed' && updatedAt && 
          updatedAt >= periodStart && updatedAt <= periodEnd) {
        ticketsClosed++;
      }
      
      if ((createdAt && createdAt >= periodStart && createdAt <= periodEnd) ||
          (updatedAt && updatedAt >= periodStart && updatedAt <= periodEnd)) {
        ticketsWorked++;
      }
      
      if (ticket.Status !== 'Closed') currentlyOpen++;
    }
  });
  
  console.log(`\n   📊 TICKET STATUS TOTALS:`);
  console.log(`   🔒 Tickets closed in period: ${ticketsClosed}`);
  console.log(`   🔄 Tickets worked in period: ${ticketsWorked}`);
  console.log(`   🔓 Currently open tickets: ${currentlyOpen}`);
  console.log(`   📈 Total agent tickets: ${agentTickets.length}`);
  
  // 5. Final calculations that appear in the dashboard
  console.log(`\n🎯 STEP 5: FINAL DASHBOARD VALUES`);
  const efficiency = calculateAgentEfficiency(tickets, timeEntries, periodStart, periodEnd, agentName);
  
  console.log(`   📋 These are the exact values that appear in ${agentName}'s row:`);
  console.log(`   👤 Support Agent: ${agentName}`);
  console.log(`   🔒 Tickets Closed: ${efficiency.ticketsClosed} (source: tickets with Status='Closed' and Updated_at in period)`);
  console.log(`   🔓 Currently Open: ${currentlyOpen} (source: tickets with Status != 'Closed')`);
  console.log(`   🏢 Companies: [This would come from ticket.Company field - not calculated here]`);
  console.log(`   ⏱️ Hours Logged: ${efficiency.hoursLogged} (source: Mavenlink time entries with date_performed in period)`);
  console.log(`   ⚡ Hours/Ticket: ${efficiency.averageHoursPerTicket} (calculation: ${efficiency.hoursLogged} hours ÷ ${hoursData.ticketCount} tickets with hours)`);
  console.log(`   🎯 Efficiency: ${efficiency.efficiency} tickets/hour (calculation: ${efficiency.ticketsClosed} closed ÷ ${efficiency.hoursLogged} hours)`);
  
  console.log(`\n✅ VALIDATION CHECKLIST:`);
  console.log(`   1. Agent name matching: Looking for Agent field = "${agentName}"`);
  console.log(`   2. Time entry matching: Using first 6 characters of notes field to match ticket IDs`);
  console.log(`   3. Date filtering: Using date_performed field for time entries, Updated_at/Created_at for tickets`);
  console.log(`   4. Period: ${periodStart.toISOString().split('T')[0]} to ${periodEnd.toISOString().split('T')[0]}`);
  console.log(`\n🔍 Check your database for any discrepancies with these calculations.`);
  
  return {
    periodStart,
    periodEnd,
    agentTicketsCount: agentTickets.length,
    matchResult,
    hoursData,
    ticketsClosed,
    ticketsWorked,
    efficiency,
    sampleTickets: agentTickets.slice(0, 10),
    sampleTimeEntries: matchResult.unmatchedEntries.slice(0, 5)
  };
}

/**
 * Calculate monthly open ticket counts for historical tracking (for timeframes > 1 month)
 * This is a safer, step-by-step implementation
 */
function calculateMonthlyOpenTickets(allTickets, monthsToAnalyze = 6) {
  // Step 1: Input validation
  if (!allTickets) {
    console.warn('⚠️ calculateMonthlyOpenTickets: allTickets is null or undefined');
    return [];
  }
  
  if (!Array.isArray(allTickets)) {
    console.warn('⚠️ calculateMonthlyOpenTickets: allTickets is not an array:', typeof allTickets);
    return [];
  }
  
  if (allTickets.length === 0) {
    console.log('📊 calculateMonthlyOpenTickets: No tickets provided, returning empty array');
    return [];
  }
  
  console.log(`📊 calculateMonthlyOpenTickets: Processing ${allTickets.length} tickets for ${monthsToAnalyze} months`);
  
  // Step 2: Date calculations
  const monthlyData = [];
  const today = new Date();
  const todayLocal = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  
  // Step 3: Generate monthly periods (excluding months before 2025-01-01)
  const effectiveStartDate = new Date(2025, 0, 1); // January 1, 2025
  
  for (let i = monthsToAnalyze - 1; i >= 0; i--) {
    try {
      // Calculate month boundaries
      const monthStart = new Date(todayLocal.getFullYear(), todayLocal.getMonth() - i, 1);
      const monthEnd = new Date(todayLocal.getFullYear(), todayLocal.getMonth() - i + 1, 0, 23, 59, 59);
      
      // Skip months that start before our effective start date
      if (monthStart < effectiveStartDate) {
        console.log(`📅 Skipping month ${monthStart.toISOString().split('T')[0]} (before effective start date)`);
        continue;
      }
      
      // Handle current month (partial)
      const isCurrentMonth = i === 0;
      const actualMonthEnd = isCurrentMonth ? todayLocal : monthEnd;
      
      // Create labels
      const monthLabel = monthStart.toLocaleString('default', { month: 'long', year: 'numeric' });
      const shortMonthLabel = monthStart.toLocaleString('default', { month: 'short', year: 'numeric' });
      
      // Initialize counters
      let openTickets = 0;
      let closedDuringMonth = 0;
      let hoursLogged = 0;
      
      // Step 4: Process tickets for this month
      for (let j = 0; j < allTickets.length; j++) {
        const ticket = allTickets[j];
        
        // Skip tickets without required fields
        if (!ticket || !ticket.Created_at) {
          continue;
        }
        
        try {
          const createdAt = new Date(ticket.Created_at);
          const updatedAt = ticket.Updated_at ? new Date(ticket.Updated_at) : null;
          const status = ticket.Status || '';
          
          // Count tickets that were open during this month
          if (createdAt <= actualMonthEnd) {
            if (status !== 'Closed' || !updatedAt || updatedAt > actualMonthEnd) {
              openTickets++;
            }
          }
          
          // Count tickets closed during this month
          if (status === 'Closed' && updatedAt && 
              updatedAt >= monthStart && updatedAt <= actualMonthEnd) {
            closedDuringMonth++;
            const hours = parseFloat(ticket.Actual_hours);
            if (!isNaN(hours)) {
              hoursLogged += hours;
            }
          }
        } catch (ticketError) {
          console.warn('⚠️ Error processing ticket:', ticket.Ticket_id, ticketError.message);
          continue;
        }
      }
      
      // Step 5: Create month data object
      const monthData = {
        month: monthLabel,
        shortMonth: shortMonthLabel,
        monthStart: monthStart.toISOString().split('T')[0],
        monthEnd: actualMonthEnd.toISOString().split('T')[0],
        monthStartStr: monthStart.toLocaleDateString(),
        monthEndStr: actualMonthEnd.toLocaleDateString(),
        openTickets: openTickets,
        closedDuringMonth: closedDuringMonth,
        ticketsClosed: closedDuringMonth, // Alias for consistency
        hoursLogged: Math.round(hoursLogged * 100) / 100,
        isCurrentMonth: isCurrentMonth,
        isPartial: isCurrentMonth
      };
      
      monthlyData.push(monthData);
      
    } catch (monthError) {
      console.error('❌ Error processing month', i, ':', monthError.message);
      continue;
    }
  }
  
  console.log(`✅ calculateMonthlyOpenTickets: Generated ${monthlyData.length} months of data`);
  return monthlyData;
}

/**
 * Get monthly summary statistics
 * Safe implementation with proper error handling
 */
function getMonthlySummary(monthlyData) {
  // Input validation
  if (!monthlyData) {
    console.warn('⚠️ getMonthlySummary: monthlyData is null or undefined');
    return createEmptyMonthlySummary();
  }
  
  if (!Array.isArray(monthlyData)) {
    console.warn('⚠️ getMonthlySummary: monthlyData is not an array:', typeof monthlyData);
    return createEmptyMonthlySummary();
  }
  
  if (monthlyData.length === 0) {
    console.log('📊 getMonthlySummary: Empty monthlyData array');
    return createEmptyMonthlySummary();
  }
  
  console.log(`📊 getMonthlySummary: Processing ${monthlyData.length} months of data`);
  
  try {
    // Calculate totals
    let totalTicketsClosed = 0;
    let totalHoursLogged = 0;
    let currentMonth = null;
    let peakMonth = null;
    let maxTickets = 0;
    
    for (let i = 0; i < monthlyData.length; i++) {
      const month = monthlyData[i];
      
      if (!month) {
        console.warn('⚠️ getMonthlySummary: Null month data at index', i);
        continue;
      }
      
      // Add to totals
      const tickets = parseInt(month.ticketsClosed) || parseInt(month.closedDuringMonth) || 0;
      const hours = parseFloat(month.hoursLogged) || 0;
      
      totalTicketsClosed += tickets;
      totalHoursLogged += hours;
      
      // Find current month
      if (month.isCurrentMonth) {
        currentMonth = month;
      }
      
      // Find peak month
      if (tickets > maxTickets) {
        maxTickets = tickets;
        peakMonth = month;
      }
    }
    
    const summary = {
      totalMonths: monthlyData.length,
      totalTicketsClosed: totalTicketsClosed,
      totalHoursLogged: Math.round(totalHoursLogged * 100) / 100,
      avgTicketsClosedPerMonth: monthlyData.length > 0 ? 
        Math.round((totalTicketsClosed / monthlyData.length) * 100) / 100 : 0,
      avgHoursLoggedPerMonth: monthlyData.length > 0 ? 
        Math.round((totalHoursLogged / monthlyData.length) * 100) / 100 : 0,
      peakMonth: peakMonth ? {
        month: peakMonth.month || peakMonth.shortMonth || 'Unknown',
        ticketsClosed: peakMonth.ticketsClosed || peakMonth.closedDuringMonth || 0,
        hoursLogged: peakMonth.hoursLogged || 0
      } : null,
      currentMonthProgress: currentMonth ? {
        month: currentMonth.month || currentMonth.shortMonth || 'Unknown',
        ticketsClosed: currentMonth.ticketsClosed || currentMonth.closedDuringMonth || 0,
        hoursLogged: currentMonth.hoursLogged || 0,
        isPartial: currentMonth.isPartial || currentMonth.isCurrentMonth || false
      } : null
    };
    
    console.log(`✅ getMonthlySummary: Generated summary for ${summary.totalTicketsClosed} total tickets`);
    return summary;
    
  } catch (error) {
    console.error('❌ Error in getMonthlySummary:', error.message);
    return createEmptyMonthlySummary();
  }
}

/**
 * Helper function to create empty monthly summary
 */
function createEmptyMonthlySummary() {
  return {
    totalMonths: 0,
    totalTicketsClosed: 0,
    totalHoursLogged: 0,
    avgTicketsClosedPerMonth: 0,
    avgHoursLoggedPerMonth: 0,
    peakMonth: null,
    currentMonthProgress: null
  };
}

module.exports = {
  calculateWeeklyOpenTickets,
  calculateConsultantWeeklyMetrics,
  getWeeklySummary,
  calculateWeeklyOpenTicketsWithHours,
  calculateDailyTicketMetrics,
  getDailySummary,
  calculateMonthlyOpenTickets,
  getMonthlySummary,
  matchTimeEntriesToTickets,
  calculateHoursForPeriod,
  calculateAgentEfficiency,
  calculateConsultantPerformanceWithEfficiency,
  generateAgentDataExample
};