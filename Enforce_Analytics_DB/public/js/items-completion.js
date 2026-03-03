// Items Completion Dashboard JavaScript

// State
let currentData = null;
let currentYear = null;
let currentQuarter = null;
let currentMonth = null;
let currentWeek = null;
let currentPeriodType = 'quarter'; // 'quarter' or 'month'

// Start date for the dashboard (Oct 1, 2025)
const START_DATE = new Date('2025-10-01');

// DOM Elements
const yearSelect = document.getElementById('yearSelect');
const quarterSelect = document.getElementById('quarterSelect');
const monthSelect = document.getElementById('monthSelect');
const weekSelect = document.getElementById('weekSelect');
const periodTypeRadios = document.querySelectorAll('input[name="periodType"]');
const refreshBtn = document.getElementById('refreshBtn');
const searchInput = document.getElementById('searchConsultant');
const completionTableBody = document.getElementById('completionTableBody');
const loadingOverlay = document.getElementById('loadingOverlay');
const errorMessage = document.getElementById('errorMessage');
const errorText = document.getElementById('errorText');
const dismissError = document.getElementById('dismissError');

// Summary metric elements
const totalConsultantsEl = document.getElementById('totalConsultants');
const totalTicketsEl = document.getElementById('totalTickets');
const totalTasksEl = document.getElementById('totalTasks');
const totalHoursEl = document.getElementById('totalHours');

// Get current quarter based on today's date
function getCurrentQuarter() {
    const today = new Date();
    const month = today.getMonth() + 1; // 1-12

    if (month >= 1 && month <= 3) return 'Q1';
    if (month >= 4 && month <= 6) return 'Q2';
    if (month >= 7 && month <= 9) return 'Q3';
    return 'Q4';
}

// Determine the current period (year and quarter) to display
function getCurrentPeriod() {
    const today = new Date();
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth() + 1;

    // Since we started tracking from Oct 1, 2025 (Q4 2025)
    if (currentYear < 2025 || (currentYear === 2025 && currentMonth < 10)) {
        return { year: 2025, quarter: 'Q4' };
    }

    // For current date, calculate the quarter
    return { year: currentYear, quarter: getCurrentQuarter() };
}

// Update the period selectors to current period
function updatePeriodSelectors() {
    const period = getCurrentPeriod();
    yearSelect.value = period.year;
    quarterSelect.value = period.quarter;
    currentYear = period.year;
    currentQuarter = period.quarter;
    currentMonth = monthSelect.value;
    currentWeek = 'all';
    updateWeekOptions();
}

/**
 * Get weeks within a date range (Monday to Sunday)
 * Returns array of { value: 'YYYY-MM-DD_YYYY-MM-DD', label: 'Mon MM/DD - Sun MM/DD' }
 */
function getWeeksInRange(startDate, endDate) {
    const weeks = [];
    const start = new Date(startDate);
    const end = new Date(endDate);

    // Find the first Monday on or after start date
    let current = new Date(start);
    const dayOfWeek = current.getDay();
    if (dayOfWeek !== 1) {
        // Move to next Monday (or current day if it's Monday)
        const daysUntilMonday = dayOfWeek === 0 ? 1 : (8 - dayOfWeek);
        current.setDate(current.getDate() + daysUntilMonday);
    }

    // If start date is before the first Monday, include partial first week
    if (start < current) {
        const firstSunday = new Date(current);
        firstSunday.setDate(firstSunday.getDate() - 1);
        if (firstSunday >= start) {
            const weekStart = formatDateForValue(start);
            const weekEnd = formatDateForValue(firstSunday > end ? end : firstSunday);
            weeks.push({
                value: `${weekStart}_${weekEnd}`,
                label: `${formatDateForLabel(start)} - ${formatDateForLabel(firstSunday > end ? end : firstSunday)}`
            });
        }
    }

    // Generate full weeks (Monday to Sunday)
    while (current <= end) {
        const weekStart = new Date(current);
        const weekEnd = new Date(current);
        weekEnd.setDate(weekEnd.getDate() + 6); // Sunday

        // Cap at end date if needed
        const actualEnd = weekEnd > end ? end : weekEnd;

        weeks.push({
            value: `${formatDateForValue(weekStart)}_${formatDateForValue(actualEnd)}`,
            label: `${formatDateForLabel(weekStart)} - ${formatDateForLabel(actualEnd)}`
        });

        // Move to next Monday
        current.setDate(current.getDate() + 7);
    }

    return weeks;
}

/**
 * Format date as YYYY-MM-DD for value
 */
function formatDateForValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Format date as Mon MM/DD for display
 */
function formatDateForLabel(date) {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const dayName = days[date.getDay()];
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return `${dayName} ${month}/${day}`;
}

/**
 * Get date range based on current selections
 */
function getDateRange() {
    const year = parseInt(currentYear);

    if (currentPeriodType === 'quarter') {
        const quarterRanges = {
            Q1: { start: `${year}-01-01`, end: `${year}-03-31` },
            Q2: { start: `${year}-04-01`, end: `${year}-06-30` },
            Q3: { start: `${year}-07-01`, end: `${year}-09-30` },
            Q4: { start: `${year}-10-01`, end: `${year}-12-31` }
        };
        return quarterRanges[currentQuarter];
    } else {
        // Month
        const month = parseInt(currentMonth);
        const lastDay = new Date(year, month, 0).getDate();
        return {
            start: `${year}-${currentMonth}-01`,
            end: `${year}-${currentMonth}-${String(lastDay).padStart(2, '0')}`
        };
    }
}

/**
 * Update week dropdown options based on current period selection
 */
function updateWeekOptions() {
    const dateRange = getDateRange();
    const weeks = getWeeksInRange(dateRange.start, dateRange.end);

    // Clear existing options
    weekSelect.innerHTML = '<option value="all">All Weeks</option>';

    // Add week options
    weeks.forEach((week, index) => {
        const option = document.createElement('option');
        option.value = week.value;
        option.textContent = `Week ${index + 1}: ${week.label}`;
        weekSelect.appendChild(option);
    });

    // Reset to "All Weeks"
    currentWeek = 'all';
    weekSelect.value = 'all';
}

/**
 * Handle period type change (Quarter vs Month)
 */
function handlePeriodTypeChange(e) {
    currentPeriodType = e.target.value;

    if (currentPeriodType === 'quarter') {
        quarterSelect.style.display = '';
        monthSelect.style.display = 'none';
    } else {
        quarterSelect.style.display = 'none';
        monthSelect.style.display = '';
    }

    updateWeekOptions();
    loadItemsCompletionData();
}

// Event Listeners
refreshBtn.addEventListener('click', loadItemsCompletionData);
searchInput.addEventListener('input', filterTable);
dismissError.addEventListener('click', hideError);

// Period type radio change
periodTypeRadios.forEach(radio => {
    radio.addEventListener('change', handlePeriodTypeChange);
});

// Add event listeners for year change
yearSelect.addEventListener('change', () => {
    currentYear = yearSelect.value;
    updateWeekOptions();
    loadItemsCompletionData();
});

// Quarter change
quarterSelect.addEventListener('change', () => {
    currentQuarter = quarterSelect.value;
    updateWeekOptions();
    loadItemsCompletionData();
});

// Month change
monthSelect.addEventListener('change', () => {
    currentMonth = monthSelect.value;
    updateWeekOptions();
    loadItemsCompletionData();
});

// Week change
weekSelect.addEventListener('change', () => {
    currentWeek = weekSelect.value;
    loadItemsCompletionData();
});

// Initialize - Load data on page load
window.addEventListener('DOMContentLoaded', () => {
    updatePeriodSelectors();
    loadItemsCompletionData();
});

/**
 * Build API URL with current filter parameters
 */
function buildApiUrl(baseUrl) {
    let url = `${baseUrl}?year=${currentYear}`;

    if (currentPeriodType === 'quarter') {
        url += `&quarter=${currentQuarter}`;
    } else {
        url += `&month=${currentMonth}`;
    }

    // Add week filter if a specific week is selected
    if (currentWeek && currentWeek !== 'all') {
        const [weekStart, weekEnd] = currentWeek.split('_');
        url += `&startDate=${weekStart}&endDate=${weekEnd}`;
    }

    return url;
}

// Main function to load items completion data
async function loadItemsCompletionData() {
    try {
        showLoading();
        hideError();

        const url = buildApiUrl('/api/items-completion');
        console.log('Fetching items completion:', url);

        const response = await fetch(url);
        const result = await response.json();

        if (!result.success) {
            throw new Error(result.error || 'Failed to load data');
        }

        currentData = result.data;
        renderSummaryMetrics(currentData.summary);
        renderComplexityAdjustedTable(currentData.consultants, currentData.summary);
        renderUtilizationMetricsTable();
        renderCompletionTable(currentData.consultants);

        hideLoading();
    } catch (error) {
        console.error('Error loading items completion data:', error);
        showError(error.message);
        hideLoading();
    }
}

// Render summary metrics
function renderSummaryMetrics(summary) {
    totalConsultantsEl.textContent = summary.total_consultants || 0;
    totalTicketsEl.textContent = (summary.total_tickets_completed || 0).toFixed(0);
    totalTasksEl.textContent = (summary.total_tasks_completed || 0).toFixed(0);
    totalHoursEl.textContent = parseFloat(summary.total_quarterly_billable_hours || 0).toFixed(1);
}

// Render complexity-adjusted stats table
function renderComplexityAdjustedTable(consultants, summary) {
    const complexityAdjustedTableBody = document.getElementById('complexityAdjustedTableBody');
    complexityAdjustedTableBody.innerHTML = '';

    // Render team benchmark (hours per item)
    const teamBenchmarkValue = document.getElementById('teamBenchmarkValue');
    if (summary.global_avg_hours_per_item) {
        teamBenchmarkValue.textContent = summary.global_avg_hours_per_item.toFixed(2);
    }

    if (!consultants || consultants.length === 0) {
        const row = document.createElement('tr');
        row.innerHTML = `
            <td colspan="10" class="no-data-message">
                <i class="fas fa-inbox"></i>
                <p>No complexity-adjusted data available for ${currentQuarter} ${currentYear}</p>
            </td>
        `;
        complexityAdjustedTableBody.appendChild(row);
        return;
    }

    // Sort consultants by complexity-adjusted items (best to worst)
    const sortedConsultants = [...consultants].sort((a, b) =>
        b.complexity_adjusted_items - a.complexity_adjusted_items
    );

    sortedConsultants.forEach((consultant) => {
        const row = document.createElement('tr');

        row.innerHTML = `
            <td>
                <div class="consultant-name">${consultant.consultant_name}</div>
                <div style="font-size: 0.85em; color: #6b7280;">${consultant.email || ''}</div>
            </td>
            <td>
                <span class="domain-badge">${consultant.domain || 'N/A'}</span>
            </td>
            <td class="number-cell">${consultant.complexity_adjusted_tickets.toFixed(2)}</td>
            <td class="number-cell">${consultant.complexity_adjusted_tasks.toFixed(2)}</td>
            <td class="number-cell">
                <span class="metric-badge badge-info">${consultant.complexity_adjusted_items.toFixed(2)}</span>
            </td>
            <td class="number-cell">
                <span class="metric-badge badge-warning">${consultant.potential_items.toFixed(2)}</span>
            </td>
            <td class="number-cell">${parseFloat(consultant.hours_billed_to_completed_items || 0).toFixed(1)} hrs</td>
            <td class="number-cell">${parseFloat(consultant.total_quarterly_billable_hours || 0).toFixed(1)} hrs</td>
            <td class="number-cell">${parseFloat(consultant.total_quarterly_nonbillable_hours || 0).toFixed(1)} hrs</td>
            <td class="number-cell">${summary.global_avg_hours_per_item.toFixed(2)} hrs</td>
        `;

        complexityAdjustedTableBody.appendChild(row);
    });
}

// Render utilization metrics table
async function renderUtilizationMetricsTable() {
    const utilizationMetricsTableBody = document.getElementById('utilizationMetricsTableBody');
    utilizationMetricsTableBody.innerHTML = '';

    try {
        // Fetch utilization data from API
        const url = buildApiUrl('/api/consultant-utilization');
        console.log('Fetching utilization:', url);
        const response = await fetch(url);
        const result = await response.json();

        if (!result.success) {
            throw new Error(result.error || 'Failed to load utilization data');
        }

        const consultants = result.consultants || [];

        if (consultants.length === 0) {
            // Build period label for the message
            let periodLabel;
            if (currentPeriodType === 'quarter') {
                periodLabel = `${currentQuarter} ${currentYear}`;
            } else {
                const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
                                    'July', 'August', 'September', 'October', 'November', 'December'];
                periodLabel = `${monthNames[parseInt(currentMonth) - 1]} ${currentYear}`;
            }

            // Check if there's a message from the API (e.g., "tracking started Oct 1, 2025")
            const message = result.message || `No utilization data available for ${periodLabel}`;

            const row = document.createElement('tr');
            row.innerHTML = `
                <td colspan="8" class="no-data-message">
                    <i class="fas fa-inbox"></i>
                    <p>${message}</p>
                </td>
            `;
            utilizationMetricsTableBody.appendChild(row);
            return;
        }

        // Sort by billable percentage (highest to lowest)
        const sortedConsultants = [...consultants].sort((a, b) =>
            b.billablePercentage - a.billablePercentage
        );

        sortedConsultants.forEach((consultant, index) => {
            const row = document.createElement('tr');

            // Highlight top performers
            if (index === 0) row.style.background = 'rgba(16, 185, 129, 0.1)';
            if (index === 1) row.style.background = 'rgba(59, 130, 246, 0.1)';
            if (index === 2) row.style.background = 'rgba(245, 158, 11, 0.1)';

            // Format billable percentage with color coding
            const pct = consultant.billablePercentage;
            let color = '#6b7280';
            let emoji = '';

            if (pct >= 90) {
                color = '#6b7280'; // Green
                emoji = '🔥';
            } else if (pct >= 80) {
                color = '#dc2626'; // Blue
                emoji = '✨';
            } else if (pct >= 70) {
                color = '#b91c1c'; // Orange
                emoji = '👍';
            } else if (pct >= 60) {
                color = '#dc2626'; // Red
                emoji = '⚠️';
            } else {
                color = '#dc2626'; // Dark red
                emoji = '❌';
            }

            row.innerHTML = `
                <td>
                    <strong>${consultant.consultant}</strong>
                </td>
                <td class="number-cell" style="font-weight: bold;">${consultant.billableHours}h</td>
                <td class="number-cell" style="color: #2c3e50;">${consultant.nonBillableHours}h</td>
                <td class="number-cell" style="color: ${consultant.ptoHours > 0 ? '#2c3e50' : '#9ca3af'};">${consultant.ptoHours}h</td>
                <td class="number-cell">${consultant.totalHoursWorked}h</td>
                <td class="number-cell" style="font-weight: bold; color: #2c3e50;">${consultant.availableHours || 0}h</td>
                <td class="number-cell" style="font-weight: bold; font-size: 1.1em;">
                    <span style="color: ${color};">${pct.toFixed(1)}% ${emoji}</span>
                </td>
                <td style="text-align: center;">
                    <button class="view-details-btn" onclick="openUtilizationValidationPage('${consultant.consultant}', '${currentYear}', '${currentQuarter}')">
                        <i class="fas fa-eye"></i> View Details
                    </button>
                </td>
            `;

            utilizationMetricsTableBody.appendChild(row);
        });

        console.log(`✅ Rendered ${sortedConsultants.length} consultant utilization rows`);

    } catch (error) {
        console.error('❌ Error loading utilization metrics:', error);

        const row = document.createElement('tr');
        row.innerHTML = `
            <td colspan="8" class="no-data-message">
                <i class="fas fa-exclamation-triangle"></i>
                <p style="color: #dc2626;">Error loading utilization data: ${error.message}</p>
            </td>
        `;
        utilizationMetricsTableBody.appendChild(row);
    }
}

// Render completion table
function renderCompletionTable(consultants) {
    completionTableBody.innerHTML = '';

    if (!consultants || consultants.length === 0) {
        const row = document.createElement('tr');
        row.innerHTML = `
            <td colspan="10" class="no-data-message">
                <i class="fas fa-inbox"></i>
                <p>No completed items found for ${currentQuarter} ${currentYear}</p>
                <p style="font-size: 0.9em; color: #6b7280;">Try selecting a different quarter or ensure data is available in the database.</p>
            </td>
        `;
        completionTableBody.appendChild(row);
        return;
    }

    // Sort consultants by total items completed (highest to lowest)
    const sortedConsultants = [...consultants].sort((a, b) => {
        const itemsA = a.total_items || 0;
        const itemsB = b.total_items || 0;
        return itemsB - itemsA; // Descending order (most to least)
    });

    sortedConsultants.forEach((consultant, index) => {
        const row = document.createElement('tr');
        row.dataset.consultantName = consultant.consultant_name;

        // Color code based on total items
        let itemsBadgeClass = 'badge-info';
        if (consultant.total_items >= 20) {
            itemsBadgeClass = 'badge-success';
        } else if (consultant.total_items >= 10) {
            itemsBadgeClass = 'badge-info';
        } else {
            itemsBadgeClass = 'badge-warning';
        }

        row.innerHTML = `
            <td>
                <div class="consultant-name">${consultant.consultant_name}</div>
                <div style="font-size: 0.85em; color: #6b7280;">${consultant.email || ''}</div>
            </td>
            <td>
                <span class="domain-badge">${consultant.domain || 'N/A'}</span>
            </td>
            <td class="number-cell">${consultant.tickets_completed || 0}</td>
            <td class="number-cell">${consultant.tasks_completed || 0}</td>
            <td class="number-cell">
                <span class="metric-badge ${itemsBadgeClass}">${consultant.total_items || 0}</span>
            </td>
            <td class="number-cell">${parseFloat(consultant.hours_billed_to_completed_items || 0).toFixed(1)} hrs</td>
            <td class="number-cell">${parseFloat(consultant.total_quarterly_billable_hours || 0).toFixed(1)} hrs</td>
            <td class="number-cell">${parseFloat(consultant.total_quarterly_nonbillable_hours || 0).toFixed(1)} hrs</td>
            <td class="number-cell">${consultant.hours_per_item || 0} hrs</td>
            <td style="text-align: center;">
                <button class="view-details-btn" onclick="openValidationPage('${consultant.consultant_name}', '${currentYear}', '${currentQuarter}')">
                    <i class="fas fa-eye"></i> View Details
                </button>
            </td>
        `;

        // Add click handler to entire row
        row.style.cursor = 'pointer';
        row.addEventListener('click', (e) => {
            // Don't trigger if clicking the button
            if (e.target.closest('.view-details-btn')) return;

            // Toggle selection
            const wasSelected = row.classList.contains('selected');
            document.querySelectorAll('#completionTableBody tr').forEach(r => r.classList.remove('selected'));
            if (!wasSelected) {
                row.classList.add('selected');
            }
        });

        completionTableBody.appendChild(row);
    });
}

// Filter table based on search input
function filterTable() {
    const searchTerm = searchInput.value.toLowerCase().trim();
    const rows = completionTableBody.querySelectorAll('tr');

    rows.forEach(row => {
        const consultantName = row.dataset.consultantName;
        if (!consultantName) {
            return; // Skip "no data" rows
        }

        const matchesSearch = consultantName.toLowerCase().includes(searchTerm);
        row.style.display = matchesSearch ? '' : 'none';
    });
}

// Open validation detail page
function openValidationPage(name, year, quarter) {
    // Build URL with current period parameters
    let url = `/items-validation.html?consultant=${encodeURIComponent(name)}&year=${year}`;

    if (currentPeriodType === 'quarter') {
        url += `&quarter=${quarter || currentQuarter}`;
    } else {
        url += `&month=${currentMonth}`;
    }

    // Add week filter if selected
    if (currentWeek && currentWeek !== 'all') {
        const [weekStart, weekEnd] = currentWeek.split('_');
        url += `&startDate=${weekStart}&endDate=${weekEnd}`;
    }

    window.open(url, '_blank');
}

// Open utilization validation detail page
function openUtilizationValidationPage(name, year, quarter) {
    // Build URL with current period parameters
    let url = `/utilization-validation.html?consultant=${encodeURIComponent(name)}&year=${year}`;

    if (currentPeriodType === 'quarter') {
        url += `&quarter=${quarter || currentQuarter}`;
    } else {
        url += `&month=${currentMonth}`;
    }

    // Add week filter if selected
    if (currentWeek && currentWeek !== 'all') {
        const [weekStart, weekEnd] = currentWeek.split('_');
        url += `&startDate=${weekStart}&endDate=${weekEnd}`;
    }

    window.open(url, '_blank');
}

// UI Helper Functions
function showLoading() {
    loadingOverlay.style.display = 'flex';
}

function hideLoading() {
    loadingOverlay.style.display = 'none';
}

function showError(message) {
    errorText.textContent = message;
    errorMessage.style.display = 'flex';
}

function hideError() {
    errorMessage.style.display = 'none';
}

// Format numbers
function formatNumber(num) {
    return new Intl.NumberFormat('en-US').format(num);
}

// Format hours
function formatHours(hours) {
    return parseFloat(hours).toFixed(1);
}

// ========================================
// EXCEL EXPORT FUNCTIONALITY
// ========================================

// Export button event listener
document.getElementById('exportBtn').addEventListener('click', exportToExcel);

/**
 * Export all 3 tables to Excel with separate sheets
 */
function exportToExcel() {
    try {
        // Check if XLSX library is loaded
        if (typeof XLSX === 'undefined') {
            alert('Excel export library not loaded. Please refresh the page and try again.');
            return;
        }

        // Build period label for filename
        let periodLabel;
        if (currentPeriodType === 'quarter') {
            periodLabel = `${currentQuarter}_${currentYear}`;
        } else {
            const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            periodLabel = `${monthNames[parseInt(currentMonth) - 1]}_${currentYear}`;
        }

        // Add week info if specific week selected
        if (currentWeek && currentWeek !== 'all') {
            periodLabel += `_Week`;
        }

        // Create workbook
        const wb = XLSX.utils.book_new();

        // Sheet 1: Items Completion
        const completionData = extractTableData('completionTable', [
            'Consultant', 'Domain', 'Tickets Closed', 'Tasks Completed', 'Total Items',
            'Hours Billed to Completed Items', 'Billable Hours This Quarter', 'Non-Billable Hours', 'Hours/Item'
        ]);
        const ws1 = XLSX.utils.aoa_to_sheet(completionData);
        setColumnWidths(ws1, [25, 15, 15, 18, 12, 28, 25, 20, 12]);
        XLSX.utils.book_append_sheet(wb, ws1, 'Items Completion');

        // Sheet 2: Complexity-Adjusted Stats
        const complexityData = extractTableData('complexityAdjustedTable', [
            'Consultant', 'Domain', 'Adjusted Tickets', 'Adjusted Tasks', 'Adjusted Total Items',
            'Potential Items', 'Hours Billed to Completed Items', 'Billable Hours This Quarter', 'Non-Billable Hours', 'Hours/Item'
        ]);
        const ws2 = XLSX.utils.aoa_to_sheet(complexityData);
        setColumnWidths(ws2, [25, 15, 18, 16, 20, 15, 28, 25, 20, 12]);
        XLSX.utils.book_append_sheet(wb, ws2, 'Complexity-Adjusted');

        // Sheet 3: Utilization Metrics
        const utilizationData = extractTableData('utilizationMetricsTable', [
            'Consultant', 'Billable Hours', 'Non-Billable', 'PTO Hours', 'Total Hours', 'Available Hours', 'Utilization %'
        ]);
        const ws3 = XLSX.utils.aoa_to_sheet(utilizationData);
        setColumnWidths(ws3, [25, 15, 15, 12, 12, 15, 15]);
        XLSX.utils.book_append_sheet(wb, ws3, 'Utilization Metrics');

        // Generate filename
        const filename = `Consultant_Metrics_${periodLabel}.xlsx`;

        // Download
        XLSX.writeFile(wb, filename);

        console.log(`✅ Exported to ${filename}`);
    } catch (error) {
        console.error('Export error:', error);
        alert('Error exporting to Excel: ' + error.message);
    }
}

/**
 * Extract data from an HTML table
 * @param {string} tableId - The table element ID
 * @param {string[]} headers - Custom headers for the sheet
 * @returns {Array[]} - 2D array of table data
 */
function extractTableData(tableId, headers) {
    const table = document.getElementById(tableId);
    if (!table) return [headers];

    const data = [headers];
    const tbody = table.querySelector('tbody');
    if (!tbody) return data;

    const rows = tbody.querySelectorAll('tr');
    rows.forEach(row => {
        // Skip "no data" message rows
        if (row.querySelector('.no-data-message')) return;

        const rowData = [];
        const cells = row.querySelectorAll('td');

        cells.forEach((cell, index) => {
            // Skip the "Actions" column (usually the last one)
            if (cell.querySelector('.view-details-btn')) return;

            // Get text content, clean it up
            let text = cell.textContent.trim();

            // Remove emoji characters
            text = text.replace(/[\u{1F300}-\u{1F9FF}]/gu, '').trim();

            // Remove "hrs" suffix for numeric columns
            if (text.endsWith(' hrs')) {
                text = text.replace(' hrs', '');
            }
            if (text.endsWith('h')) {
                text = text.replace('h', '');
            }

            // Remove % sign for percentage columns and convert to number
            if (text.endsWith('%')) {
                text = text.replace('%', '');
            }

            // Try to convert to number if it looks like one
            const num = parseFloat(text);
            if (!isNaN(num) && text !== '') {
                rowData.push(num);
            } else {
                rowData.push(text);
            }
        });

        if (rowData.length > 0) {
            data.push(rowData);
        }
    });

    return data;
}

/**
 * Set column widths for a worksheet
 * @param {Object} ws - XLSX worksheet
 * @param {number[]} widths - Array of column widths
 */
function setColumnWidths(ws, widths) {
    ws['!cols'] = widths.map(w => ({ wch: w }));
}
