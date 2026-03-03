// Global variables
let consultantData = [];
let thirtyDayData = [];
let weeklyMetricsData = null;
let chartInstances = {};
let currentTimeframe = 'months1';
let currentConsultant = 'all';
let currentChartView = 'weekly';
let dailyMetricsDataExclude = [];
let dailyMetricsDataInclude = [];
let ticketAnalysisMode = 'by-consultant'; // Keep for backward compatibility with existing API calls
let ticketAnalysisFilter = 'all';
let chartViewLevel = 'all-types';
let chartDataView = 'both';
let availableTicketTypes = [];
let availableConsultants = [];

// API Configuration
const API_URL = window.location.origin + '/api/consultants';

// DOM Elements
const timeframeFilter = document.getElementById('timeframeFilter');
const consultantFilter = document.getElementById('consultantFilter');
const chartViewFilter = document.getElementById('chartViewFilter');
const chartViewLevelFilter = document.getElementById('chartViewLevel');
const chartDataViewFilter = document.getElementById('chartDataView');
const ticketAnalysisFilterDropdown = document.getElementById('ticketAnalysisFilter');
const ticketAnalysisFilterLabel = document.getElementById('ticketAnalysisFilterLabel');
const refreshBtn = document.getElementById('refreshBtn');
const searchConsultant = document.getElementById('searchConsultant');
const sortBy = document.getElementById('sortBy');
// Removed separate 30-day controls - now using unified table
const loadingOverlay = document.getElementById('loadingOverlay');
const errorMessage = document.getElementById('errorMessage');
const successMessage = document.getElementById('successMessage');

// Utility functions
function roundTo2Decimals(num) {
    return Math.round((num || 0) * 100) / 100;
}

function formatNumber(num) {
    return roundTo2Decimals(num).toFixed(2);
}

function getTimeframeTitle() {
    const timeframeMap = {
        'months1': 'Last Month',
        'months2': 'Last 2 Months', 
        'months3': 'Last 3 Months',
        'months4': 'Last 4 Months',
        'months5': 'Last 5 Months',
        'months6': 'Last 6 Months',
        'all': 'Last 12 Months'
    };
    return timeframeMap[currentTimeframe] || 'Support';
}

function updateChartTitle(chartId, title, subtitle) {
    const chartContainer = document.getElementById(chartId)?.closest('.chart-container');
    if (chartContainer) {
        const titleElement = chartContainer.querySelector('.chart-header h2');
        const subtitleElement = chartContainer.querySelector('.chart-header p');
        
        if (titleElement) {
            // Keep the icon but update the text
            const icon = titleElement.querySelector('i');
            const iconHtml = icon ? icon.outerHTML + ' ' : '';
            const tooltipSpan = titleElement.querySelector('.tooltip-container');
            const tooltipHtml = tooltipSpan ? tooltipSpan.outerHTML : '';
            titleElement.innerHTML = iconHtml + title + ' ' + tooltipHtml;
        }
        
        if (subtitleElement) {
            subtitleElement.textContent = subtitle;
        }
    }
}

function normalizeName(name) {
    if (!name || typeof name !== 'string') {
        return name;
    }
    
    const trimmedName = name.trim();
    const nameMap = {
        'Chris King': 'Christopher King',
        'Chris Richmond': 'Christopher Richmond',
        'Bob ': 'Robert ',
        'Mike ': 'Michael ',
        'Bill ': 'William ',
        'Jim ': 'James ',
        'Dan ': 'Daniel ',
        'Dave ': 'David ',
        'Steve ': 'Steven ',
        'Matt ': 'Matthew ',
        'Tony ': 'Anthony ',
        'Joe ': 'Joseph ',
        'Tom ': 'Thomas ',
        'Rick ': 'Richard ',
        'Nick ': 'Nicholas ',
        'Ben ': 'Benjamin ',
        'Sam ': 'Samuel ',
        'Alex ': 'Alexander ',
        'Andy ': 'Andrew ',
        'Tim ': 'Timothy ',
        'Pat ': 'Patrick ',
        'Rob ': 'Robert ',
        'Ken ': 'Kenneth ',
        'Will ': 'William '
    };
    
    if (nameMap[trimmedName]) {
        return nameMap[trimmedName];
    }
    
    for (const [nickname, fullName] of Object.entries(nameMap)) {
        if (trimmedName.startsWith(nickname)) {
            return trimmedName.replace(nickname, fullName);
        }
    }
    
    return trimmedName;
}

function setupSmartTooltips() {
    console.log('🎯 Setting up smart tooltip positioning...');
    
    const tooltipContainers = document.querySelectorAll('.tooltip-container');
    
    tooltipContainers.forEach(container => {
        container.addEventListener('mouseenter', function() {
            const tooltip = this.querySelector('.tooltip');
            if (!tooltip) return;
            
            this.classList.remove('tooltip-below', 'tooltip-left', 'tooltip-right');
            
            const containerRect = this.getBoundingClientRect();
            
            if (containerRect.top < 150) {
                this.classList.add('tooltip-below');
            } else if (containerRect.left < 160) {
                this.classList.add('tooltip-left');
            } else if (containerRect.right > window.innerWidth - 160) {
                this.classList.add('tooltip-right');
            }
            
            if (this.closest('th')) {
                this.classList.add('tooltip-below');
            }
        });
    });
    
    console.log('✅ Smart tooltip positioning setup complete');
}

// Initialize dashboard
document.addEventListener('DOMContentLoaded', () => {
    console.log('🚀 TICKETS-ONLY Dashboard initializing...');
    
    setupEventListeners();
    setupSmartTooltips();
    loadDashboardData();
    Promise.all([
        loadConsultantList(),
        loadTicketTypes()
    ]).then(() => {
        updateDrillDownFilter();
        updateUnifiedChartVisibility();
    });
});

function setupEventListeners() {
    timeframeFilter?.addEventListener('change', handleTimeframeChange);
    consultantFilter?.addEventListener('change', handleConsultantChange);
    chartViewFilter?.addEventListener('change', handleChartViewChange);
    chartViewLevelFilter?.addEventListener('change', handleChartViewLevelChange);
    chartDataViewFilter?.addEventListener('change', handleChartDataViewChange);
    ticketAnalysisFilterDropdown?.addEventListener('change', handleTicketAnalysisFilterChange);
    refreshBtn?.addEventListener('click', handleRefresh);
    searchConsultant?.addEventListener('input', handleSearch);
    sortBy?.addEventListener('change', handleSort);
    // Removed separate 30-day event listeners
    document.getElementById('dismissError')?.addEventListener('click', hideError);
    
    console.log('✅ Event listeners set up');
}

function handleTimeframeChange() {
    currentTimeframe = timeframeFilter.value;
    console.log('📅 Timeframe changed to:', currentTimeframe);
    
    // Clear any existing chart instances to force refresh
    if (chartInstances.thirtyDay) {
        chartInstances.thirtyDay.destroy();
        chartInstances.thirtyDay = null;
    }
    if (chartInstances.unifiedAnalysis) {
        chartInstances.unifiedAnalysis.destroy();
        chartInstances.unifiedAnalysis = null;
    }
    
    loadDashboardData();
}

function handleConsultantChange() {
    currentConsultant = consultantFilter.value;
    console.log('👤 Consultant filter changed to:', currentConsultant);
    loadDashboardData();
}

function handleChartViewChange() {
    currentChartView = chartViewFilter.value;
    console.log('📊 Chart view changed to:', currentChartView);
    
    // Re-render the chart with current data
    if (currentChartView === 'weekly') {
        // Use existing weekly data
        if (weeklyMetricsData && weeklyMetricsData.weeklyBreakdown) {
            update30DayChart(weeklyMetricsData);
        } else {
            console.warn('⚠️ No weekly data available, reloading...');
            loadDashboardData();
        }
    } else {
        // Use daily data with different weekend modes - use correct pre-calculated data
        const weekendMode = currentChartView.replace('daily-', '');
        const dataToUse = weekendMode === 'exclude' ? dailyMetricsDataExclude : dailyMetricsDataInclude;
        updateDailyChart(dataToUse, weekendMode);
    }
}

function handleChartViewLevelChange() {
    chartViewLevel = chartViewLevelFilter.value;
    console.log('🔄 Chart view level changed to:', chartViewLevel);
    updateUnifiedChartVisibility();
    updateUnifiedChart();
}

function handleChartDataViewChange() {
    chartDataView = chartDataViewFilter.value;
    console.log('🔄 Chart data view changed to:', chartDataView);
    updateUnifiedChartVisibility();
    updateUnifiedChart();
}


function handleTicketAnalysisFilterChange() {
    ticketAnalysisFilter = ticketAnalysisFilterDropdown.value;
    console.log('🎯 Drill-down filter changed to:', ticketAnalysisFilter);
    updateUnifiedChart();
}

function handleRefresh() {
    console.log('🔄 Refreshing TICKETS-ONLY dashboard...');
    refreshBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Refreshing...';
    
    Promise.all([
        loadDashboardData(),
        loadConsultantList()
    ]).finally(() => {
        refreshBtn.innerHTML = '<i class="fas fa-sync-alt"></i> Refresh';
        showSuccess('Support dashboard refreshed successfully!');
    });
}

function handleSearch() {
    const searchTerm = searchConsultant.value.toLowerCase();
    const isAllTime = currentTimeframe === 'all';
    const sourceData = isAllTime ? consultantData : thirtyDayData;
    
    const filteredData = sourceData.filter(consultant => {
        const normalizedName = normalizeName(consultant.name).toLowerCase();
        return normalizedName.includes(searchTerm) || consultant.name.toLowerCase().includes(searchTerm);
    });
    
    if (isAllTime) {
        renderUnifiedTable(filteredData, null);
    } else {
        renderUnifiedTable(null, { consultantBreakdown: filteredData });
    }
}

function handleSort() {
    const sortField = sortBy.value;
    const isAllTime = currentTimeframe === 'all';
    const sourceData = isAllTime ? consultantData : thirtyDayData;
    
    const sortedData = [...sourceData].sort((a, b) => {
        if (sortField === 'name') {
            return a.name.localeCompare(b.name);
        }
        // Handle different field names between all-time and time-range data
        const aValue = a[sortField] || 0;
        const bValue = b[sortField] || 0;
        return bValue - aValue;
    });
    
    if (isAllTime) {
        renderUnifiedTable(sortedData, null);
    } else {
        renderUnifiedTable(null, { consultantBreakdown: sortedData });
    }
}

// 30-day search function removed - now using unified table

// 30-day sort function removed - now using unified table

async function loadDashboardData() {
    try {
        showLoading(true);
        console.log('📊 Loading TICKETS-ONLY dashboard data...');
        
        const response = await fetch(`${API_URL}/metrics?timeframe=${currentTimeframe}&consultant=${currentConsultant}`);
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const data = await response.json();
        console.log('✅ TICKETS-ONLY Dashboard data loaded:', data);

        // Handle both old and new API formats
        const metricsData = data.analytics || data.thirtyDayMetrics || {};

        // Store data globally - Handle new format (data.data) or old format (data.metrics)
        consultantData = data.data || data.metrics || [];

        // Store 30-day data - Handle both formats
        if (metricsData.consultantBreakdown) {
            thirtyDayData = metricsData.consultantBreakdown;
            console.log('✅ 30-day data stored:', thirtyDayData.length, 'consultants');
        } else {
            console.warn('⚠️ No 30-day consultant breakdown data found');
            thirtyDayData = [];
        }

        // Store exclude weekends data
        if (metricsData.dailyBreakdownExclude) {
            dailyMetricsDataExclude = metricsData.dailyBreakdownExclude;
            console.log('✅ Daily data (exclude weekends) stored:', dailyMetricsDataExclude.length, 'days');
            
            // Debug: Show the last few days to check if today is correctly identified
            const lastFewDays = dailyMetricsDataExclude.slice(-5);
            lastFewDays.forEach(day => {
                console.log(`  ${day.dateStr} (${day.dayName}) - isToday: ${day.isToday}, isWeekend: ${day.isWeekend}`);
            });
        }

        // Store include all days data
        if (metricsData.dailyBreakdownInclude) {
            dailyMetricsDataInclude = metricsData.dailyBreakdownInclude;
            console.log('✅ Daily data (include all) stored:', dailyMetricsDataInclude.length, 'days');
        }

        updateMetricsCards(data.summary);
        updateCharts(consultantData);

        // Store weekly metrics data globally for view switching
        weeklyMetricsData = metricsData;

        // Update chart based on current view selection
        if (currentChartView === 'weekly') {
            update30DayChart(metricsData);
        } else {
            const weekendMode = currentChartView.replace('daily-', '');
            const dataToUse = weekendMode === 'exclude' ? dailyMetricsDataExclude : dailyMetricsDataInclude;
            updateDailyChart(dataToUse, weekendMode);
        }
        updateTableHeaders();
        renderUnifiedTable(consultantData, metricsData);
        // Top performers section removed
        
        setTimeout(setupSmartTooltips, 100);
        showLoading(false);
        
    } catch (error) {
        console.error('❌ Error loading dashboard data:', error);
        showError('Failed to load support ticket data: ' + error.message);
        showLoading(false);
    }
}

async function loadConsultantList() {
    try {
        console.log('👥 Loading support agent list...');

        const response = await fetch(`${API_URL}/list`);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const result = await response.json();

        // Handle new API format: { success: true, consultants: [...], count: N }
        const consultants = result.consultants || result || [];
        const consultantNames = consultants.map(c => c.consultant_name || c);

        console.log('✅ Support agent list loaded:', consultantNames.length, 'agents');

        consultantFilter.innerHTML = '<option value="all">👥 All Support Agents</option>';
        availableConsultants = consultantNames; // Store for dynamic filtering

        consultantNames.forEach(consultant => {
            const option = document.createElement('option');
            option.value = consultant;
            option.textContent = consultant;
            consultantFilter.appendChild(option);
        });

    } catch (error) {
        console.error('❌ Error loading consultant list:', error);
    }
}

async function loadTicketTypes() {
    try {
        console.log('🎫 Loading ticket types...');
        
        // Get all ticket types from the existing API
        const response = await fetch(`${API_URL}/tickets-by-type?timeframe=all`);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const result = await response.json();
        if (result.success && result.data) {
            availableTicketTypes = result.data.map(item => item.type).filter(type => type && type.trim());
            console.log('✅ Ticket types loaded:', availableTicketTypes.length, 'types:', availableTicketTypes);
        } else {
            console.warn('⚠️ No ticket types data received:', result);
            availableTicketTypes = [];
        }
        
    } catch (error) {
        console.error('❌ Error loading ticket types:', error);
        availableTicketTypes = [];
    }
}

function updateDrillDownFilter() {
    if (!ticketAnalysisFilterDropdown || !ticketAnalysisFilterLabel) return;
    
    console.log('🔄 Updating drill-down filter. View level:', chartViewLevel);
    
    ticketAnalysisFilterDropdown.innerHTML = '';
    
    if (chartViewLevel === 'type-breakdown') {
        ticketAnalysisFilterLabel.textContent = '🎯 Select Type:';
        
        // Add placeholder option
        const placeholderOption = document.createElement('option');
        placeholderOption.value = 'all';
        placeholderOption.textContent = '🔍 Select a Type';
        placeholderOption.disabled = true;
        placeholderOption.selected = true;
        ticketAnalysisFilterDropdown.appendChild(placeholderOption);
        
        availableTicketTypes.forEach(type => {
            const option = document.createElement('option');
            option.value = type;
            option.textContent = type;
            ticketAnalysisFilterDropdown.appendChild(option);
        });
        
        console.log('✅ Populated', availableTicketTypes.length, 'type options for breakdown');
    }
    
    ticketAnalysisFilter = 'all';
}

function updateMetricsCards(summary) {
    console.log('📈 Updating metrics cards...');
    
    if (!summary) {
        console.warn('⚠️ No summary data provided');
        return;
    }
    
    updateElement('totalConsultants', summary.totalConsultants || 0);
    updateElement('totalTicketsClosed', summary.totalTicketsClosed || 0);
    updateElement('totalBillableHours', formatNumber(summary.totalBillableHours || 0));
    updateElement('averageHoursPerTicket', formatNumber(summary.averageHoursPerTicket || 0));
    
    console.log('✅ Metrics cards updated');
}

function updateCharts(metrics) {
    console.log('📊 Updating charts...');
    
    if (!metrics || metrics.length === 0) {
        console.warn('⚠️ No metrics data for charts');
        showChartError('topPerformersChart', 'No support data available');
        showChartError('ticketsByTypeChart', 'No ticket data available');
        return;
    }
    
    showChartLoading('unifiedAnalysisChart');
    
    setTimeout(() => {
        updateUnifiedChart(metrics);
        console.log('✅ Charts updated');
    }, 100);
}

function update30DayChart(thirtyDayMetrics) {
    console.log('📊 Updating 30-day chart...');
    
    if (!thirtyDayMetrics || !thirtyDayMetrics.weeklyBreakdown || thirtyDayMetrics.weeklyBreakdown.length === 0) {
        console.warn('⚠️ No 30-day metrics data');
        showChartError('thirtyDayChart', 'No 30-day activity data available');
        return;
    }
    
    // Debug: Check weekly breakdown data
    thirtyDayMetrics.weeklyBreakdown.forEach(week => {
        console.log(`  ${week.week}: ${week.weekStartStr} to ${week.weekEndStr} - isCurrentWeek: ${week.isCurrentWeek}`);
    });
    
    showChartLoading('thirtyDayChart');
    
    setTimeout(() => {
        updateThirtyDayBreakdownChart(thirtyDayMetrics);
        console.log('✅ 30-day chart updated');
    }, 100);
}

function showChartLoading(chartId) {
    const canvas = document.getElementById(chartId);
    if (canvas && canvas.parentElement) {
        const wrapper = canvas.parentElement;
        if (!wrapper.querySelector('.chart-loading')) {
            const loadingDiv = document.createElement('div');
            loadingDiv.className = 'chart-loading';
            loadingDiv.innerHTML = '<i class="fas fa-spinner fa-spin"></i>&nbsp;&nbsp;Loading chart...';
            wrapper.appendChild(loadingDiv);
            canvas.style.display = 'none';
        }
    }
}

function showChartError(chartId, message) {
    const canvas = document.getElementById(chartId);
    if (canvas && canvas.parentElement) {
        const wrapper = canvas.parentElement;
        const loading = wrapper.querySelector('.chart-loading');
        if (loading) loading.remove();
        
        if (!wrapper.querySelector('.chart-error')) {
            const errorDiv = document.createElement('div');
            errorDiv.className = 'chart-error';
            errorDiv.innerHTML = `<i class="fas fa-exclamation-triangle"></i>&nbsp;&nbsp;${message}`;
            wrapper.appendChild(errorDiv);
            canvas.style.display = 'none';
        }
    }
}

function clearChartStates(chartId) {
    const canvas = document.getElementById(chartId);
    if (canvas && canvas.parentElement) {
        const wrapper = canvas.parentElement;
        const loading = wrapper.querySelector('.chart-loading');
        const error = wrapper.querySelector('.chart-error');
        if (loading) loading.remove();
        if (error) error.remove();
        canvas.style.display = 'block';
    }
}


function updateUnifiedChartVisibility() {
    const drillDownFilterGroup = document.getElementById('drillDownFilterGroup');
    
    // Show drill-down filter only for type-breakdown view
    const showDrillDown = chartViewLevel === 'type-breakdown';
    drillDownFilterGroup.style.display = showDrillDown ? 'block' : 'none';
    
    // Update the drill-down filter options based on view level
    updateDrillDownFilter();
    
    // Update chart title and icon based on current settings
    const chartIcon = document.getElementById('unifiedChartIcon');
    const chartTitle = document.getElementById('unifiedChartTitle');
    const chartSubtitle = document.getElementById('unifiedChartSubtitle');
    const chartTooltip = document.getElementById('unifiedChartTooltip');
    
    // Generate dynamic title based on view level and data view
    let titleText = '';
    let subtitleText = '';
    let tooltipText = '';
    let iconClass = 'fas fa-chart-bar';
    
    // Determine base view description
    let viewDescription = '';
    switch(chartViewLevel) {
        case 'all-types':
            viewDescription = 'Ticket Types';
            break;
        case 'all-consultants':
            viewDescription = 'All Consultants';
            break;
        case 'type-breakdown':
            const selectedType = ticketAnalysisFilter !== 'all' ? ` (${ticketAnalysisFilter})` : '';
            viewDescription = `Consultants by Type${selectedType}`;
            break;
    }
    
    // Generate title based on data view
    if (chartDataView === 'both') {
        titleText = `${viewDescription} - Tickets & Efficiency`;
        subtitleText = 'Side-by-Side: Tickets Closed vs Hours per Ticket';
        tooltipText = `<strong>Dual Analysis</strong><br>Shows both volume and efficiency for ${viewDescription.toLowerCase()}.`;
        iconClass = 'fas fa-chart-bar';
    } else if (chartDataView === 'tickets-only') {
        titleText = `${viewDescription} - Tickets Closed`;
        subtitleText = 'Total Tickets Resolved';
        tooltipText = `<strong>Volume Analysis</strong><br>Shows tickets closed for ${viewDescription.toLowerCase()}.`;
        iconClass = 'fas fa-chart-bar';
    } else if (chartDataView === 'efficiency-only') {
        titleText = `${viewDescription} - Efficiency`;
        subtitleText = 'Average Hours per Ticket';
        tooltipText = `<strong>Efficiency Analysis</strong><br>Shows hours per ticket for ${viewDescription.toLowerCase()}. Lower is better.`;
        iconClass = 'fas fa-gauge-high';
    } else { // type-efficiency
        titleText = `${viewDescription} - Type Efficiency Variance`;
        subtitleText = 'Difference from Type Average (% and Hours)';
        tooltipText = `<strong>Variance Analysis</strong><br>Shows how much each consultant differs from their ticket type average. Green = more efficient, Red = less efficient.`;
        iconClass = 'fas fa-chart-line';
    }
    
    chartIcon.className = iconClass;
    chartTitle.textContent = titleText;
    chartSubtitle.textContent = subtitleText;
    chartTooltip.innerHTML = tooltipText;
}

async function updateUnifiedChart(metrics = null) {
    const chartId = 'unifiedAnalysisChart';
    const ctx = document.getElementById(chartId);
    if (!ctx) return;
    
    if (chartInstances.unifiedAnalysis) {
        chartInstances.unifiedAnalysis.destroy();
    }
    
    // Use consultantData if metrics is not provided
    const dataToUse = metrics || consultantData;
    console.log('🔄 Updating unified chart - ViewLevel:', chartViewLevel, 'DataView:', chartDataView, 'Data available:', dataToUse?.length || 0);
    
    try {
        switch(chartViewLevel) {
            case 'all-types':
                if (chartDataView === 'tickets-only') {
                    await updateAllTypesTicketsChart(chartId, ctx);
                } else if (chartDataView === 'efficiency-only') {
                    await updateAllTypesEfficiencyChart(chartId, ctx, dataToUse);
                } else if (chartDataView === 'type-efficiency') {
                    updateAllTypesTypeEfficiencyChart(chartId, ctx, dataToUse);
                } else { // both
                    await updateAllTypesDualChart(chartId, ctx, dataToUse);
                }
                break;
                
            case 'all-consultants':
                if (chartDataView === 'tickets-only') {
                    updateAllConsultantsTicketsChart(chartId, ctx, dataToUse);
                } else if (chartDataView === 'efficiency-only') {
                    updateAllConsultantsEfficiencyChart(chartId, ctx, dataToUse);
                } else if (chartDataView === 'type-efficiency') {
                    updateAllConsultantsTypeEfficiencyChart(chartId, ctx, dataToUse);
                } else { // both
                    updateAllConsultantsDualChart(chartId, ctx, dataToUse);
                }
                break;
                
            case 'type-breakdown':
                if (chartDataView === 'tickets-only') {
                    await updateTypeBreakdownTicketsChart(chartId, ctx);
                } else if (chartDataView === 'efficiency-only') {
                    updateTypeBreakdownEfficiencyChart(chartId, ctx, dataToUse);
                } else if (chartDataView === 'type-efficiency') {
                    updateTypeBreakdownTypeEfficiencyChart(chartId, ctx, dataToUse);
                } else { // both
                    await updateTypeBreakdownDualChart(chartId, ctx, dataToUse);
                }
                break;
        }
    } catch (error) {
        console.error('❌ Error updating unified chart:', error);
        showChartError(chartId, 'Error loading chart data');
    }
}

// New dual chart functions for side-by-side comparison
async function updateDualChartByType(chartId, ctx, metrics) {
    try {
        // Get both ticket counts and efficiency data from reliable API endpoints
        const [ticketsResponse, efficiencyResponse] = await Promise.all([
            fetch(`${API_URL}/tickets-by-type?timeframe=${currentTimeframe}&consultant=all`),
            fetch(`${API_URL}/efficiency-by-type?timeframe=${currentTimeframe}`)
        ]);
        
        const ticketsResult = await ticketsResponse.json();
        const efficiencyResult = await efficiencyResponse.json();
        
        if (!ticketsResult.success || !ticketsResult.data || ticketsResult.data.length === 0) {
            showChartError(chartId, 'No ticket type data available');
            return;
        }
        
        if (!efficiencyResult.success || !efficiencyResult.data || efficiencyResult.data.length === 0) {
            showChartError(chartId, 'No efficiency data available');
            return;
        }
        
        // Create efficiency map for fast lookup
        const efficiencyMap = new Map();
        efficiencyResult.data.forEach(item => {
            efficiencyMap.set(item.type, parseFloat(item.averageHours));
        });
        
        // Merge ticket counts with efficiency data
        const chartData = ticketsResult.data.map(item => {
            const efficiency = efficiencyMap.get(item.type) || 0;
            return {
                type: item.type,
                ticketCount: item.count,
                efficiency: efficiency
            };
        });
        
        const labels = chartData.map(item => item.type);
        const ticketCounts = chartData.map(item => item.ticketCount);
        const efficiencyValues = chartData.map(item => item.efficiency);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: 'Tickets Closed',
                        data: ticketCounts,
                        backgroundColor: 'rgba(54, 162, 235, 0.8)',
                        borderColor: 'rgba(54, 162, 235, 1)',
                        borderWidth: 1,
                        yAxisID: 'y'
                    },
                    {
                        label: 'Hours per Ticket',
                        data: efficiencyValues,
                        backgroundColor: 'rgba(255, 99, 132, 0.8)',
                        borderColor: 'rgba(255, 99, 132, 1)',
                        borderWidth: 1,
                        yAxisID: 'y1'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const item = chartData[context.dataIndex];
                                if (context.datasetIndex === 0) {
                                    return `Tickets Closed: ${context.parsed.y}`;
                                } else {
                                    return `Hours per Ticket: ${formatNumber(context.parsed.y)}h`;
                                }
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Ticket Types', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        type: 'linear',
                        display: true,
                        position: 'left',
                        title: { display: true, text: 'Tickets Closed', font: { size: 12, weight: 'bold' } },
                        beginAtZero: true
                    },
                    y1: {
                        type: 'linear',
                        display: true,
                        position: 'right',
                        title: { display: true, text: 'Hours per Ticket', font: { size: 12, weight: 'bold' } },
                        grid: { drawOnChartArea: false },
                        beginAtZero: true,
                        ticks: { callback: function(value) { return formatNumber(value) + 'h'; } }
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log('✅ Dual chart by type created');
    } catch (error) {
        console.error('❌ Error creating dual chart by type:', error);
        showChartError(chartId, 'Error loading dual chart data');
    }
}

function updateDualChartByConsultant(chartId, ctx, metrics) {
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available');
        return;
    }
    
    try {
        let consultantsWithData = metrics
            .filter(consultant => consultant.hoursPerTicket > 0 && consultant.ticketsClosed > 0);
        
        // Apply consultant filter if specific consultant selected
        if (ticketAnalysisFilter !== 'all') {
            const targetConsultant = consultantsWithData.find(c => c.name === ticketAnalysisFilter);
            if (targetConsultant) {
                // Show the selected consultant plus others for comparison
                consultantsWithData = consultantsWithData
                    .sort((a, b) => {
                        // Put selected consultant first, then sort others by performance
                        if (a.name === ticketAnalysisFilter) return -1;
                        if (b.name === ticketAnalysisFilter) return 1;
                        return b.ticketsClosed - a.ticketsClosed;
                    })
                    .slice(0, 10); // Limit to 10 for focused comparison
            }
        } else {
            consultantsWithData = consultantsWithData
                .sort((a, b) => b.ticketsClosed - a.ticketsClosed) // Sort by tickets closed
                .slice(0, 15); // Limit to top 15 for readability
        }
        
        if (consultantsWithData.length === 0) {
            showChartError(chartId, 'No valid consultant data available');
            return;
        }
        
        const names = consultantsWithData.map(c => {
            const nameParts = c.name.split(' ');
            return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
        });
        const ticketCounts = consultantsWithData.map(c => c.ticketsClosed);
        const efficiencyValues = consultantsWithData.map(c => c.hoursPerTicket);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: names,
                datasets: [
                    {
                        label: 'Tickets Closed',
                        data: ticketCounts,
                        backgroundColor: 'rgba(54, 162, 235, 0.8)',
                        borderColor: 'rgba(54, 162, 235, 1)',
                        borderWidth: 1,
                        yAxisID: 'y'
                    },
                    {
                        label: 'Hours per Ticket',
                        data: efficiencyValues,
                        backgroundColor: 'rgba(255, 99, 132, 0.8)',
                        borderColor: 'rgba(255, 99, 132, 1)',
                        borderWidth: 1,
                        yAxisID: 'y1'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const consultant = consultantsWithData[context.dataIndex];
                                if (context.datasetIndex === 0) {
                                    return `Tickets Closed: ${context.parsed.y}`;
                                } else {
                                    return `Hours per Ticket: ${formatNumber(context.parsed.y)}h`;
                                }
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Consultants', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        type: 'linear',
                        display: true,
                        position: 'left',
                        title: { display: true, text: 'Tickets Closed', font: { size: 12, weight: 'bold' } },
                        beginAtZero: true
                    },
                    y1: {
                        type: 'linear',
                        display: true,
                        position: 'right',
                        title: { display: true, text: 'Hours per Ticket', font: { size: 12, weight: 'bold' } },
                        grid: { drawOnChartArea: false },
                        beginAtZero: true,
                        ticks: { callback: function(value) { return formatNumber(value) + 'h'; } }
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log('✅ Dual chart by consultant created');
    } catch (error) {
        console.error('❌ Error creating dual chart by consultant:', error);
        showChartError(chartId, 'Error loading consultant dual chart');
    }
}

function updateTicketsByConsultantChart(chartId, ctx, metrics) {
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available');
        return;
    }
    
    try {
        let consultantsWithTickets = metrics
            .filter(consultant => consultant.ticketsClosed > 0);
        
        // Apply consultant filter if specific consultant selected
        if (ticketAnalysisFilter !== 'all') {
            const targetConsultant = consultantsWithTickets.find(c => c.name === ticketAnalysisFilter);
            if (targetConsultant) {
                consultantsWithTickets = consultantsWithTickets
                    .sort((a, b) => {
                        if (a.name === ticketAnalysisFilter) return -1;
                        if (b.name === ticketAnalysisFilter) return 1;
                        return b.ticketsClosed - a.ticketsClosed;
                    })
                    .slice(0, 10);
            }
        } else {
            consultantsWithTickets = consultantsWithTickets
                .sort((a, b) => b.ticketsClosed - a.ticketsClosed)
                .slice(0, 20);
        }
        
        if (consultantsWithTickets.length === 0) {
            showChartError(chartId, 'No consultant ticket data available');
            return;
        }
        
        const names = consultantsWithTickets.map(c => {
            const nameParts = c.name.split(' ');
            return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
        });
        const ticketCounts = consultantsWithTickets.map(c => c.ticketsClosed);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: names,
                datasets: [{
                    label: 'Tickets Closed',
                    data: ticketCounts,
                    backgroundColor: 'rgba(54, 162, 235, 0.8)',
                    borderColor: 'rgba(54, 162, 235, 1)',
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const consultant = consultantsWithTickets[context.dataIndex];
                                return [
                                    `Tickets Closed: ${context.parsed.y}`,
                                    `Total Hours: ${formatNumber(consultant.billableHours)}h`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Consultants', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        title: { display: true, text: 'Tickets Closed', font: { size: 12, weight: 'bold' } },
                        beginAtZero: true
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log('✅ Tickets by consultant chart created');
    } catch (error) {
        console.error('❌ Error creating tickets by consultant chart:', error);
        showChartError(chartId, 'Error loading consultant ticket data');
    }
}

// ===== HIERARCHICAL CHART FUNCTIONS =====

// Level 1: All Types
async function updateAllTypesTicketsChart(chartId, ctx) {
    // Reuse existing logic but always show all types
    return await updateTicketsByTypeChartUnified(chartId, ctx, true); // force all types
}

async function updateAllTypesEfficiencyChart(chartId, ctx, metrics) {
    // Use the API endpoint for accurate type efficiency calculation
    try {
        const response = await fetch(`${API_URL}/efficiency-by-type?timeframe=${currentTimeframe}`);
        const result = await response.json();
        
        if (!result.success || !result.data || result.data.length === 0) {
            showChartError(chartId, 'No efficiency data available by type');
            return;
        }
        
        const chartData = result.data;
        const types = chartData.map(item => item.type);
        const efficiencyValues = chartData.map(item => parseFloat(item.averageHours));
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: types,
                datasets: [{
                    label: 'Hours per Ticket',
                    data: efficiencyValues,
                    backgroundColor: 'rgba(231, 76, 60, 0.8)',
                    borderColor: 'rgba(231, 76, 60, 1)',
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    y: {
                        beginAtZero: true,
                        title: {
                            display: true,
                            text: 'Hours per Ticket'
                        }
                    },
                    x: {
                        title: {
                            display: true,
                            text: 'Ticket Type'
                        }
                    }
                },
                plugins: {
                    legend: {
                        display: true,
                        position: 'top'
                    },
                    tooltip: {
                        callbacks: {
                            afterLabel: function(context) {
                                const typeData = chartData[context.dataIndex];
                                return `Total Tickets: ${typeData.ticketCount}\nTotal Hours: ${parseFloat(typeData.totalHours).toFixed(1)}`;
                            }
                        }
                    }
                }
            }
        });
        
        console.log('✅ All Types efficiency chart updated with', chartData.length, 'types');
        
    } catch (error) {
        console.error('❌ Error updating All Types efficiency chart:', error);
        showChartError(chartId, 'Error loading efficiency data');
    }
}

async function updateAllTypesDualChart(chartId, ctx, metrics) {
    // Reuse existing logic but always show all types
    return await updateDualChartByType(chartId, ctx, metrics, true); // force all types
}

// Level 2: All Consultants
function updateAllConsultantsTicketsChart(chartId, ctx, metrics) {
    return updateTicketsByConsultantChart(chartId, ctx, metrics, true); // force all consultants
}

function updateAllConsultantsEfficiencyChart(chartId, ctx, metrics) {
    return updateEfficiencyByConsultantChartUnified(chartId, ctx, metrics, true); // force all consultants
}

function updateAllConsultantsDualChart(chartId, ctx, metrics) {
    return updateDualChartByConsultant(chartId, ctx, metrics, true); // force all consultants
}

function updateAllTypesTypeEfficiencyChart(chartId, ctx, metrics) {
    // For "All Types" - show average type efficiency by ticket type
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available for type efficiency analysis');
        return;
    }
    
    // Group consultants by type and calculate average type efficiency
    const typeEfficiencyMap = new Map();
    
    metrics.forEach(consultant => {
        const dominantType = consultant.dominantType;
        const typeEfficiency = consultant.typeEfficiency || 0;
        
        if (dominantType && dominantType !== 'Unknown' && consultant.ticketsClosed > 0) {
            if (!typeEfficiencyMap.has(dominantType)) {
                typeEfficiencyMap.set(dominantType, {
                    type: dominantType,
                    efficiencies: [],
                    consultantCount: 0
                });
            }
            
            const typeData = typeEfficiencyMap.get(dominantType);
            typeData.efficiencies.push(typeEfficiency);
            typeData.consultantCount += 1;
        }
    });
    
    // Calculate average efficiency for each type
    const chartData = Array.from(typeEfficiencyMap.values()).map(typeData => ({
        type: typeData.type,
        avgEfficiency: typeData.efficiencies.reduce((sum, eff) => sum + eff, 0) / typeData.efficiencies.length,
        consultantCount: typeData.consultantCount
    })).sort((a, b) => a.avgEfficiency - b.avgEfficiency); // Sort by efficiency
    
    if (chartData.length === 0) {
        showChartError(chartId, 'No type efficiency data available');
        return;
    }
    
    const types = chartData.map(item => item.type);
    const efficiencyValues = chartData.map(item => item.avgEfficiency);
    
    // Color based on efficiency: green for negative (better), red for positive (worse)
    const backgroundColors = efficiencyValues.map(value => 
        value <= 0 ? 'rgba(46, 204, 113, 0.8)' : 'rgba(231, 76, 60, 0.8)'
    );
    const borderColors = efficiencyValues.map(value => 
        value <= 0 ? 'rgba(46, 204, 113, 1)' : 'rgba(231, 76, 60, 1)'
    );
    
    clearChartStates(chartId);
    
    chartInstances.unifiedAnalysis = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: types,
            datasets: [{
                label: 'Type Efficiency Variance (%)',
                data: efficiencyValues,
                backgroundColor: backgroundColors,
                borderColor: borderColors,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: 'Efficiency Variance (%)'
                    },
                    grid: {
                        color: function(context) {
                            return context.tick.value === 0 ? 'rgba(0, 0, 0, 0.3)' : 'rgba(0, 0, 0, 0.1)';
                        }
                    }
                },
                x: {
                    title: {
                        display: true,
                        text: 'Ticket Type'
                    }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    position: 'top'
                },
                tooltip: {
                    callbacks: {
                        afterLabel: function(context) {
                            const typeData = chartData[context.dataIndex];
                            const sign = typeData.avgEfficiency >= 0 ? '+' : '';
                            return `${sign}${typeData.avgEfficiency.toFixed(1)}% from type average\nConsultants: ${typeData.consultantCount}`;
                        }
                    }
                }
            }
        }
    });
    
    console.log('✅ Type efficiency by types chart updated with', chartData.length, 'types');
}

function updateAllConsultantsTypeEfficiencyChart(chartId, ctx, metrics) {
    // For "All Consultants" - show individual consultant type efficiency
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available for type efficiency analysis');
        return;
    }
    
    // Filter consultants with valid type efficiency data
    const consultantsWithEfficiency = metrics
        .filter(consultant => 
            consultant.typeEfficiency != null && 
            consultant.dominantType && 
            consultant.dominantType !== 'Unknown' &&
            consultant.ticketsClosed > 0
        )
        .sort((a, b) => a.typeEfficiency - b.typeEfficiency) // Sort by efficiency
        .slice(0, 20); // Limit to top 20 for readability
    
    if (consultantsWithEfficiency.length === 0) {
        showChartError(chartId, 'No consultant type efficiency data available');
        return;
    }
    
    const names = consultantsWithEfficiency.map(c => {
        const nameParts = c.name.split(' ');
        return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
    });
    const efficiencyValues = consultantsWithEfficiency.map(c => c.typeEfficiency);
    
    // Color based on efficiency: green for negative (better), red for positive (worse)
    const backgroundColors = efficiencyValues.map(value => 
        value <= 0 ? 'rgba(46, 204, 113, 0.8)' : 'rgba(231, 76, 60, 0.8)'
    );
    const borderColors = efficiencyValues.map(value => 
        value <= 0 ? 'rgba(46, 204, 113, 1)' : 'rgba(231, 76, 60, 1)'
    );
    
    clearChartStates(chartId);
    
    chartInstances.unifiedAnalysis = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: names,
            datasets: [{
                label: 'Type Efficiency Variance (%)',
                data: efficiencyValues,
                backgroundColor: backgroundColors,
                borderColor: borderColors,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: 'Efficiency Variance (%)'
                    },
                    grid: {
                        color: function(context) {
                            return context.tick.value === 0 ? 'rgba(0, 0, 0, 0.3)' : 'rgba(0, 0, 0, 0.1)';
                        }
                    }
                },
                x: {
                    title: {
                        display: true,
                        text: 'Consultant'
                    }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    position: 'top'
                },
                tooltip: {
                    callbacks: {
                        afterLabel: function(context) {
                            const consultant = consultantsWithEfficiency[context.dataIndex];
                            return `Type: ${consultant.dominantType}\n${consultant.typeEfficiencyText}`;
                        }
                    }
                }
            }
        }
    });
    
    console.log('✅ Type efficiency by consultants chart updated with', consultantsWithEfficiency.length, 'consultants');
}

// Level 3: Type Breakdown
async function updateTypeBreakdownTicketsChart(chartId, ctx) {
    if (ticketAnalysisFilter === 'all') {
        showChartError(chartId, 'Please select a ticket type to break down');
        return;
    }
    // Show consultants for the selected type
    return await updateConsultantsForTypeChart(chartId, ctx, ticketAnalysisFilter);
}

function updateTypeBreakdownEfficiencyChart(chartId, ctx, metrics) {
    if (ticketAnalysisFilter === 'all') {
        showChartError(chartId, 'Please select a ticket type to break down');
        return;
    }
    // Show consultant efficiency for the selected type
    return updateConsultantsEfficiencyForTypeChart(chartId, ctx, metrics, ticketAnalysisFilter);
}

async function updateTypeBreakdownDualChart(chartId, ctx, metrics) {
    if (ticketAnalysisFilter === 'all') {
        showChartError(chartId, 'Please select a ticket type to break down');
        return;
    }
    // Show dual chart for consultants working on the selected type
    return await updateConsultantsDualForTypeChart(chartId, ctx, metrics, ticketAnalysisFilter);
}

function updateTypeBreakdownTypeEfficiencyChart(chartId, ctx, metrics) {
    if (ticketAnalysisFilter === 'all') {
        showChartError(chartId, 'Please select a ticket type to break down');
        return;
    }
    
    // Show type efficiency for consultants working on the selected type
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available for type efficiency analysis');
        return;
    }
    
    // Filter consultants who work on the selected type and have efficiency data
    const consultantsForType = metrics
        .filter(consultant => 
            consultant.dominantType === ticketAnalysisFilter && 
            consultant.typeEfficiency != null && 
            consultant.ticketsClosed > 0
        )
        .sort((a, b) => a.typeEfficiency - b.typeEfficiency); // Sort by efficiency (lower is better)
    
    if (consultantsForType.length === 0) {
        showChartError(chartId, `No type efficiency data available for consultants working on ${ticketAnalysisFilter}`);
        return;
    }
    
    const names = consultantsForType.map(c => {
        const nameParts = c.name.split(' ');
        return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
    });
    const efficiencyValues = consultantsForType.map(c => c.typeEfficiency);
    
    // Color based on efficiency: green for negative (better), red for positive (worse)
    const backgroundColors = efficiencyValues.map(value => 
        value <= 0 ? 'rgba(46, 204, 113, 0.8)' : 'rgba(231, 76, 60, 0.8)'
    );
    const borderColors = efficiencyValues.map(value => 
        value <= 0 ? 'rgba(46, 204, 113, 1)' : 'rgba(231, 76, 60, 1)'
    );
    
    clearChartStates(chartId);
    
    chartInstances.unifiedAnalysis = new Chart(ctx, {
        type: 'bar',
        data: {
            labels: names,
            datasets: [{
                label: `${ticketAnalysisFilter} Type Efficiency Variance (%)`,
                data: efficiencyValues,
                backgroundColor: backgroundColors,
                borderColor: borderColors,
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            scales: {
                y: {
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: 'Efficiency Variance (%)'
                    },
                    grid: {
                        color: function(context) {
                            return context.tick.value === 0 ? 'rgba(0, 0, 0, 0.3)' : 'rgba(0, 0, 0, 0.1)';
                        }
                    }
                },
                x: {
                    title: {
                        display: true,
                        text: 'Consultant'
                    }
                }
            },
            plugins: {
                legend: {
                    display: true,
                    position: 'top'
                },
                tooltip: {
                    callbacks: {
                        afterLabel: function(context) {
                            const consultant = consultantsForType[context.dataIndex];
                            return `${consultant.typeEfficiencyText}\nTickets: ${consultant.ticketsClosed}`;
                        }
                    }
                }
            }
        }
    });
    
    console.log('✅ Type efficiency breakdown chart updated with', consultantsForType.length, 'consultants for', ticketAnalysisFilter);
}

// Helper functions for Type Breakdown level
async function updateConsultantsForTypeChart(chartId, ctx, selectedType) {
    try {
        const response = await fetch(`${API_URL}/consultants-by-type?timeframe=${currentTimeframe}&type=${selectedType}`);
        const result = await response.json();
        
        if (!result.success || !result.data || result.data.length === 0) {
            showChartError(chartId, `No consultants found working on ${selectedType} tickets`);
            return;
        }
        
        const chartData = result.data;
        const labels = chartData.map(item => {
            const nameParts = item.consultant.split(' ');
            return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
        });
        const dataValues = chartData.map(item => item.count);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: `${selectedType} Tickets Closed`,
                    data: dataValues,
                    backgroundColor: 'rgba(54, 162, 235, 0.8)',
                    borderColor: 'rgba(54, 162, 235, 1)',
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const item = chartData[context.dataIndex];
                                return [
                                    `${selectedType} Tickets: ${context.parsed.y}`,
                                    `Avg Hours: ${item.averageHours || 'N/A'}h`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Consultants', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        title: { display: true, text: `${selectedType} Tickets Closed`, font: { size: 12, weight: 'bold' } },
                        beginAtZero: true
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log(`✅ Type breakdown chart created for ${selectedType}`);
    } catch (error) {
        console.error(`❌ Error creating type breakdown chart for ${selectedType}:`, error);
        showChartError(chartId, 'Error loading consultant data for this type');
    }
}

function updateConsultantsEfficiencyForTypeChart(chartId, ctx, metrics, selectedType) {
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available');
        return;
    }
    
    try {
        // Filter consultants who work on the selected type
        const consultantsForType = metrics.filter(consultant => 
            consultant.dominantType === selectedType && 
            consultant.hoursPerTicket > 0 && 
            consultant.ticketsClosed > 0
        ).sort((a, b) => a.hoursPerTicket - b.hoursPerTicket); // Sort by efficiency
        
        if (consultantsForType.length === 0) {
            showChartError(chartId, `No efficiency data available for consultants working on ${selectedType}`);
            return;
        }
        
        const names = consultantsForType.map(c => {
            const nameParts = c.name.split(' ');
            return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
        });
        const efficiencyValues = consultantsForType.map(c => c.hoursPerTicket);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: names,
                datasets: [{
                    label: 'Hours per Ticket',
                    data: efficiencyValues,
                    backgroundColor: efficiencyValues.map(hours => {
                        if (hours <= 2) return 'rgba(46, 204, 113, 0.8)';
                        if (hours <= 4) return 'rgba(52, 152, 219, 0.8)';
                        if (hours <= 6) return 'rgba(241, 196, 15, 0.8)';
                        return 'rgba(231, 76, 60, 0.8)';
                    }),
                    borderColor: efficiencyValues.map(hours => {
                        if (hours <= 2) return '#6b7280';
                        if (hours <= 4) return '#dc2626';
                        if (hours <= 6) return '#9ca3af';
                        return '#b91c1c';
                    }),
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const consultant = consultantsForType[context.dataIndex];
                                return [
                                    `${selectedType} Efficiency: ${formatNumber(context.parsed.y)}h per ticket`,
                                    `${selectedType} Tickets: ${consultant.ticketsClosed}`,
                                    `Total Hours: ${formatNumber(consultant.billableHours)}h`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Consultants', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        title: { display: true, text: `${selectedType} Hours per Ticket`, font: { size: 12, weight: 'bold' } },
                        beginAtZero: true,
                        ticks: { callback: function(value) { return formatNumber(value) + 'h'; } }
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log(`✅ Type breakdown efficiency chart created for ${selectedType}`);
    } catch (error) {
        console.error(`❌ Error creating type breakdown efficiency chart for ${selectedType}:`, error);
        showChartError(chartId, 'Error loading consultant efficiency data');
    }
}

async function updateConsultantsDualForTypeChart(chartId, ctx, metrics, selectedType) {
    try {
        // Get ticket data for consultants working on this type
        const response = await fetch(`${API_URL}/consultants-by-type?timeframe=${currentTimeframe}&type=${selectedType}`);
        const result = await response.json();
        
        if (!result.success || !result.data || result.data.length === 0) {
            showChartError(chartId, `No consultant data found for ${selectedType} tickets`);
            return;
        }
        
        // Get efficiency data from metrics for consultants working on this type
        const consultantsForType = metrics?.filter(consultant => 
            consultant.dominantType === selectedType && 
            consultant.hoursPerTicket > 0 && 
            consultant.ticketsClosed > 0
        ) || [];
        
        // Merge ticket counts with efficiency data
        const chartData = result.data.map(ticketItem => {
            const consultant = consultantsForType.find(c => c.name === ticketItem.consultant);
            return {
                consultant: ticketItem.consultant,
                ticketCount: ticketItem.count,
                efficiency: consultant ? consultant.hoursPerTicket : 0
            };
        }).filter(item => item.efficiency > 0); // Only include consultants with efficiency data
        
        if (chartData.length === 0) {
            showChartError(chartId, `No complete data available for ${selectedType} consultants`);
            return;
        }
        
        const labels = chartData.map(item => {
            const nameParts = item.consultant.split(' ');
            return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
        });
        const ticketCounts = chartData.map(item => item.ticketCount);
        const efficiencyValues = chartData.map(item => item.efficiency);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: `${selectedType} Tickets Closed`,
                        data: ticketCounts,
                        backgroundColor: 'rgba(54, 162, 235, 0.8)',
                        borderColor: 'rgba(54, 162, 235, 1)',
                        borderWidth: 1,
                        yAxisID: 'y'
                    },
                    {
                        label: 'Hours per Ticket',
                        data: efficiencyValues,
                        backgroundColor: 'rgba(255, 99, 132, 0.8)',
                        borderColor: 'rgba(255, 99, 132, 1)',
                        borderWidth: 1,
                        yAxisID: 'y1'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const item = chartData[context.dataIndex];
                                if (context.datasetIndex === 0) {
                                    return `${selectedType} Tickets: ${context.parsed.y}`;
                                } else {
                                    return `${selectedType} Hours/Ticket: ${formatNumber(context.parsed.y)}h`;
                                }
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Consultants', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        type: 'linear',
                        display: true,
                        position: 'left',
                        title: { display: true, text: `${selectedType} Tickets Closed`, font: { size: 12, weight: 'bold' } },
                        beginAtZero: true
                    },
                    y1: {
                        type: 'linear',
                        display: true,
                        position: 'right',
                        title: { display: true, text: 'Hours per Ticket', font: { size: 12, weight: 'bold' } },
                        grid: { drawOnChartArea: false },
                        beginAtZero: true,
                        ticks: { callback: function(value) { return formatNumber(value) + 'h'; } }
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log(`✅ Type breakdown dual chart created for ${selectedType}`);
    } catch (error) {
        console.error(`❌ Error creating type breakdown dual chart for ${selectedType}:`, error);
        showChartError(chartId, 'Error loading consultant dual data');
    }
}

async function updateTicketsByTypeChartUnified(chartId, ctx, forceAll = false) {
    try {
        let response, result, chartData, labels, dataValues;
        
        if (ticketAnalysisFilter === 'all') {
            // Show all ticket types
            response = await fetch(`${API_URL}/tickets-by-type?timeframe=${currentTimeframe}&consultant=all`);
            result = await response.json();
            
            if (!result.success || !result.data || result.data.length === 0) {
                showChartError(chartId, 'No ticket type data available');
                return;
            }
            
            chartData = result.data;
            labels = chartData.map(item => item.type);
            dataValues = chartData.map(item => item.count);
        } else {
            // Show ticket types for a specific consultant
            response = await fetch(`${API_URL}/tickets-by-type?timeframe=${currentTimeframe}&consultant=${ticketAnalysisFilter}`);
            result = await response.json();
            
            if (!result.success || !result.data || result.data.length === 0) {
                showChartError(chartId, 'No ticket type data available for this consultant');
                return;
            }
            
            chartData = result.data;
            labels = chartData.map(item => item.type);
            dataValues = chartData.map(item => item.count);
        }
        
        clearChartStates(chartId);
        
        // Create bar chart
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Tickets Closed',
                    data: dataValues,
                    backgroundColor: [
                        'rgba(54, 162, 235, 0.8)', 'rgba(255, 99, 132, 0.8)', 'rgba(75, 192, 192, 0.8)',
                        'rgba(255, 205, 86, 0.8)', 'rgba(153, 102, 255, 0.8)', 'rgba(255, 159, 64, 0.8)',
                        'rgba(199, 199, 199, 0.8)', 'rgba(83, 102, 255, 0.8)', 'rgba(255, 99, 255, 0.8)',
                        'rgba(54, 255, 235, 0.8)', 'rgba(255, 205, 132, 0.8)', 'rgba(132, 255, 132, 0.8)',
                        'rgba(255, 132, 205, 0.8)', 'rgba(132, 205, 255, 0.8)', 'rgba(205, 132, 255, 0.8)'
                    ],
                    borderColor: [
                        'rgba(54, 162, 235, 1)', 'rgba(255, 99, 132, 1)', 'rgba(75, 192, 192, 1)',
                        'rgba(255, 205, 86, 1)', 'rgba(153, 102, 255, 1)', 'rgba(255, 159, 64, 1)',
                        'rgba(199, 199, 199, 1)', 'rgba(83, 102, 255, 1)', 'rgba(255, 99, 255, 1)',
                        'rgba(54, 255, 235, 1)', 'rgba(255, 205, 132, 1)', 'rgba(132, 255, 132, 1)',
                        'rgba(255, 132, 205, 1)', 'rgba(132, 205, 255, 1)', 'rgba(205, 132, 255, 1)'
                    ],
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const item = chartData[context.dataIndex];
                                const labels = [`Tickets Closed: ${context.parsed.y}`];
                                if (item.averageHours) {
                                    labels.push(`Avg Hours: ${item.averageHours}h`);
                                }
                                return labels;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { 
                            display: true, 
                            text: (ticketAnalysisMode === 'by-type' && ticketAnalysisFilter !== 'all') ? 'Consultants' : 'Ticket Types',
                            font: { size: 12, weight: 'bold' }
                        },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        title: { 
                            display: true, 
                            text: 'Number of Tickets Closed',
                            font: { size: 12, weight: 'bold' }
                        },
                        beginAtZero: true,
                        ticks: { precision: 0 }
                    }
                },
                animation: { duration: 800 }
            }
        });
        console.log('✅ Unified tickets by type chart created');
    } catch (error) {
        console.error('❌ Error creating unified tickets by type chart:', error);
        showChartError(chartId, 'Error loading ticket data');
    }
}

function updateEfficiencyByTypeChartUnifiedFromData(chartId, ctx, metrics) {
    console.log('🔍 Efficiency by type chart - received metrics:', metrics?.length || 0, 'consultants');
    
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant data available for type efficiency analysis');
        return;
    }
    
    // Debug: Check the first consultant's data structure
    if (metrics.length > 0) {
        console.log('📊 Sample consultant data:', {
            name: metrics[0].name,
            dominantType: metrics[0].dominantType,
            hoursPerTicket: metrics[0].hoursPerTicket,
            ticketsClosed: metrics[0].ticketsClosed,
            billableHours: metrics[0].billableHours
        });
    }
    
    try {
        // Group consultants by their dominant type and calculate averages
        const typeEfficiencyMap = new Map();
        let validConsultants = 0;
        let consultantsWithType = 0;
        let consultantsWithUnknownType = 0;
        
        // Filter metrics by consultant if one is selected
        const filteredMetrics = ticketAnalysisFilter === 'all' ? 
            metrics : 
            metrics.filter(consultant => consultant.name === ticketAnalysisFilter);
        
        filteredMetrics.forEach(consultant => {
            const dominantType = consultant.dominantType;
            const hoursPerTicket = consultant.hoursPerTicket;
            const ticketsClosed = consultant.ticketsClosed || 0;
            const billableHours = consultant.billableHours || 0;
            
            // Count consultants with dominant type info
            if (dominantType) {
                if (dominantType === 'Unknown') {
                    consultantsWithUnknownType++;
                } else {
                    consultantsWithType++;
                }
            }
            
            // Only include consultants with valid efficiency data and a dominant type
            if (dominantType && dominantType !== 'Unknown' && hoursPerTicket > 0 && ticketsClosed > 0) {
                validConsultants++;
                
                if (!typeEfficiencyMap.has(dominantType)) {
                    typeEfficiencyMap.set(dominantType, {
                        type: dominantType,
                        totalHours: 0,
                        totalTickets: 0,
                        consultantCount: 0
                    });
                }
                
                const typeData = typeEfficiencyMap.get(dominantType);
                typeData.totalHours += billableHours;
                typeData.totalTickets += ticketsClosed;
                typeData.consultantCount += 1;
            }
        });
        
        console.log('📊 Data processing results:', {
            totalConsultants: filteredMetrics.length,
            consultantsWithType,
            consultantsWithUnknownType,
            validConsultants,
            uniqueTypes: typeEfficiencyMap.size
        });
        
        if (typeEfficiencyMap.size === 0) {
            showChartError(chartId, 'No efficiency data available by type');
            return;
        }
        
        // Calculate average hours per ticket for each type
        const chartData = Array.from(typeEfficiencyMap.values()).map(typeData => ({
            type: typeData.type,
            averageHours: typeData.totalTickets > 0 ? (typeData.totalHours / typeData.totalTickets) : 0,
            ticketCount: typeData.totalTickets,
            totalHours: typeData.totalHours,
            consultantCount: typeData.consultantCount
        })).filter(item => item.averageHours > 0)
          .sort((a, b) => a.averageHours - b.averageHours); // Sort by efficiency (lower is better)
        
        if (chartData.length === 0) {
            showChartError(chartId, 'No valid efficiency data available by type');
            return;
        }
        
        const labels = chartData.map(item => item.type);
        const dataValues = chartData.map(item => item.averageHours);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [{
                    label: 'Average Hours per Ticket',
                    data: dataValues,
                    backgroundColor: dataValues.map(hours => {
                        if (hours <= 2) return 'rgba(46, 204, 113, 0.8)';
                        if (hours <= 4) return 'rgba(52, 152, 219, 0.8)';
                        if (hours <= 6) return 'rgba(241, 196, 15, 0.8)';
                        return 'rgba(231, 76, 60, 0.8)';
                    }),
                    borderColor: dataValues.map(hours => {
                        if (hours <= 2) return '#6b7280';
                        if (hours <= 4) return '#dc2626';
                        if (hours <= 6) return '#9ca3af';
                        return '#b91c1c';
                    }),
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const item = chartData[context.dataIndex];
                                return [
                                    `Average Hours: ${formatNumber(context.parsed.y)}h per ticket`,
                                    `Total Tickets: ${item.ticketCount}`,
                                    `Total Hours: ${formatNumber(item.totalHours)}h`,
                                    `Consultants: ${item.consultantCount}`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Ticket Types', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        title: { display: true, text: 'Average Hours per Ticket', font: { size: 12, weight: 'bold' } },
                        beginAtZero: true,
                        ticks: { callback: function(value) { return formatNumber(value) + 'h'; } }
                    }
                },
                animation: { duration: 800 }
            }
        });
        console.log('✅ Unified efficiency by type chart created from existing data');
    } catch (error) {
        console.error('❌ Error creating unified efficiency by type chart from data:', error);
        showChartError(chartId, 'Error processing efficiency data');
    }
}

function updateEfficiencyByConsultantChartUnified(chartId, ctx, metrics) {
    if (!metrics || metrics.length === 0) {
        showChartError(chartId, 'No consultant efficiency data available');
        return;
    }
    
    try {
        let consultantsWithEfficiency = metrics
            .filter(consultant => consultant.hoursPerTicket > 0 && consultant.ticketsClosed > 0);
        
        // Apply consultant filter if specific consultant selected
        if (ticketAnalysisFilter !== 'all') {
            const targetConsultant = consultantsWithEfficiency.find(c => c.name === ticketAnalysisFilter);
            if (targetConsultant) {
                consultantsWithEfficiency = consultantsWithEfficiency
                    .sort((a, b) => {
                        if (a.name === ticketAnalysisFilter) return -1;
                        if (b.name === ticketAnalysisFilter) return 1;
                        return a.hoursPerTicket - b.hoursPerTicket;
                    })
                    .slice(0, 10);
            }
        } else {
            consultantsWithEfficiency = consultantsWithEfficiency
                .sort((a, b) => a.hoursPerTicket - b.hoursPerTicket)
                .slice(0, 20);
        }
        
        if (consultantsWithEfficiency.length === 0) {
            showChartError(chartId, 'No consultant efficiency data available');
            return;
        }
        
        const names = consultantsWithEfficiency.map(c => {
            const nameParts = c.name.split(' ');
            return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
        });
        const efficiencyValues = consultantsWithEfficiency.map(c => c.hoursPerTicket);
        
        clearChartStates(chartId);
        
        chartInstances.unifiedAnalysis = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: names,
                datasets: [{
                    label: 'Average Hours per Ticket',
                    data: efficiencyValues,
                    backgroundColor: efficiencyValues.map(hours => {
                        if (hours <= 2) return 'rgba(46, 204, 113, 0.8)';
                        if (hours <= 4) return 'rgba(52, 152, 219, 0.8)';
                        if (hours <= 6) return 'rgba(241, 196, 15, 0.8)';
                        return 'rgba(231, 76, 60, 0.8)';
                    }),
                    borderColor: efficiencyValues.map(hours => {
                        if (hours <= 2) return '#6b7280';
                        if (hours <= 4) return '#dc2626';
                        if (hours <= 6) return '#9ca3af';
                        return '#b91c1c';
                    }),
                    borderWidth: 1
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            label: function(context) {
                                const consultant = consultantsWithEfficiency[context.dataIndex];
                                return [
                                    `Average Hours: ${formatNumber(context.parsed.y)}h per ticket`,
                                    `Tickets Closed: ${consultant.ticketsClosed}`,
                                    `Total Hours: ${formatNumber(consultant.billableHours)}h`
                                ];
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        title: { display: true, text: 'Consultants', font: { size: 12, weight: 'bold' } },
                        ticks: { maxRotation: 45, font: { size: 10 } }
                    },
                    y: {
                        title: { display: true, text: 'Average Hours per Ticket', font: { size: 12, weight: 'bold' } },
                        beginAtZero: true,
                        ticks: { callback: function(value) { return formatNumber(value) + 'h'; } }
                    }
                },
                animation: { duration: 800 }
            }
        });
        console.log('✅ Unified efficiency by consultant chart created');
    } catch (error) {
        console.error('❌ Error creating unified efficiency by consultant chart:', error);
        showChartError(chartId, 'Error loading consultant efficiency data');
    }
}

function updateThirtyDayBreakdownChart(thirtyDayMetrics) {
    const chartId = 'thirtyDayChart';
    const ctx = document.getElementById(chartId);
    if (!ctx) return;
    
    if (chartInstances.thirtyDay) {
        chartInstances.thirtyDay.destroy();
    }
    
    // Note: Using real backend monthly data - no mock data generation needed
    
    // Determine which breakdown data to use based on available data and timeframe
    let breakdownData, breakdownType, chartTitle, chartSubtitle;
    
    console.log('🔍 Debug timeframe detection:');
    console.log('  - currentTimeframe:', currentTimeframe);
    console.log('  - monthlyBreakdown exists:', !!thirtyDayMetrics.monthlyBreakdown);
    console.log('  - monthlyBreakdown length:', thirtyDayMetrics.monthlyBreakdown?.length || 0);
    console.log('  - weeklyBreakdown exists:', !!thirtyDayMetrics.weeklyBreakdown);
    console.log('  - weeklyBreakdown length:', thirtyDayMetrics.weeklyBreakdown?.length || 0);
    
    // Check if monthly data is available and if timeframe indicates we should use monthly
    const shouldUseMonthly = currentTimeframe && 
        (currentTimeframe.startsWith('months') && currentTimeframe !== 'months1') || 
        currentTimeframe === 'all';
    
    console.log('  - shouldUseMonthly:', shouldUseMonthly);
    
    if (shouldUseMonthly && thirtyDayMetrics.monthlyBreakdown && thirtyDayMetrics.monthlyBreakdown.length > 0) {
        breakdownData = thirtyDayMetrics.monthlyBreakdown;
        breakdownType = 'monthly';
        chartTitle = getTimeframeTitle() + ' Support Activity (MONTHLY VIEW)';
        chartSubtitle = `Monthly Closed Tickets, Open Tickets & Support Hours (${breakdownData.length} months)`;
        console.log('📊 Using monthly breakdown:', breakdownData.length, 'months');
    } else if (thirtyDayMetrics.weeklyBreakdown && thirtyDayMetrics.weeklyBreakdown.length > 0) {
        breakdownData = thirtyDayMetrics.weeklyBreakdown;
        breakdownType = 'weekly';
        chartTitle = getTimeframeTitle() + ' Support Activity (WEEKLY VIEW)';
        chartSubtitle = `Weekly Closed Tickets, Open Tickets & Support Hours (${breakdownData.length} weeks)`;
        console.log('📊 Using weekly breakdown:', breakdownData.length, 'weeks');
    } else {
        console.warn('⚠️ No breakdown data available');
        showChartError(chartId, 'No activity data available');
        return;
    }
    
    console.log(`📊 Updating chart with ${breakdownType} breakdown:`, breakdownData.length, 'periods');
    
    // Update chart title and subtitle
    updateChartTitle('thirtyDayChart', chartTitle, chartSubtitle);
    
    // Map data based on breakdown type
    let labels, ticketsClosed, hoursLogged, openTicketsData, isCurrentPeriod;
    
    if (breakdownType === 'monthly') {
        labels = breakdownData.map(month => 
            month.isCurrentMonth ? `${month.shortMonth} (In Progress)` : month.shortMonth
        );
        ticketsClosed = breakdownData.map(month => month.closedDuringMonth || month.ticketsClosed || 0);
        hoursLogged = breakdownData.map(month => month.hoursLogged || 0);
        openTicketsData = breakdownData.map(month => month.openTickets || 0);
        isCurrentPeriod = breakdownData.map(month => month.isCurrentMonth || false);
    } else {
        // Weekly breakdown
        labels = breakdownData.map(week => 
            week.isCurrentWeek ? `${week.week} (In Progress)` : week.week
        );
        ticketsClosed = breakdownData.map(week => week.closedDuringWeek || week.ticketsClosed || 0);
        hoursLogged = breakdownData.map(week => week.hoursLogged || 0);
        openTicketsData = breakdownData.map(week => week.openTickets || 0);
        isCurrentPeriod = breakdownData.map(week => week.isCurrentWeek || false);
    }
    
    // Create styling arrays for current period distinction
    const closedBarColors = isCurrentPeriod.map(isCurrent => 
        isCurrent ? 'rgba(46, 204, 113, 0.3)' : 'rgba(46, 204, 113, 0.6)'
    );
    const closedBorderColors = isCurrentPeriod.map(isCurrent => 
        isCurrent ? '#6b7280' : '#6b7280'
    );
    const closedBorderDash = isCurrentPeriod.map(isCurrent => 
        isCurrent ? [5, 5] : []
    );
    
    try {
        clearChartStates(chartId);
        chartInstances.thirtyDay = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        label: `Tickets Closed (${breakdownType === 'monthly' ? 'Monthly' : 'Weekly'})`,
                        data: ticketsClosed,
                        backgroundColor: closedBarColors,
                        borderColor: closedBorderColors,
                        borderWidth: 2,
                        yAxisID: 'y'
                    },
                    {
                        label: 'Open Tickets (Historical)',
                        data: openTicketsData,
                        backgroundColor: 'rgba(52, 152, 219, 0.3)',
                        borderColor: '#dc2626',
                        type: 'line',
                        fill: false,
                        yAxisID: 'y',
                        tension: 0,
                        pointBackgroundColor: isCurrentPeriod.map(isCurrent => 
                            isCurrent ? 'rgba(220, 38, 38, 0.5)' : '#dc2626'
                        ),
                        pointBorderColor: isCurrentPeriod.map(isCurrent => 
                            isCurrent ? '#dc2626' : '#dc2626'
                        ),
                        pointRadius: isCurrentPeriod.map(isCurrent => 
                            isCurrent ? 6 : 4
                        ),
                        borderDash: isCurrentPeriod.map((isCurrent, index) => 
                            isCurrent && index > 0 ? [5, 5] : []
                        )
                    },
                    {
                        label: 'Support Hours Logged',
                        data: hoursLogged,
                        type: 'line',
                        backgroundColor: 'rgba(231, 76, 60, 0.1)',
                        borderColor: '#b91c1c',
                        fill: false,
                        yAxisID: 'y1',
                        tension: 0.1,
                        pointBackgroundColor: isCurrentPeriod.map(isCurrent => 
                            isCurrent ? 'rgba(185, 28, 28, 0.5)' : '#b91c1c'
                        ),
                        pointBorderColor: isCurrentPeriod.map(isCurrent => 
                            isCurrent ? '#b91c1c' : '#b91c1c'
                        ),
                        pointRadius: isCurrentPeriod.map(isCurrent => 
                            isCurrent ? 6 : 4
                        ),
                        borderDash: isCurrentPeriod.map((isCurrent, index) => 
                            isCurrent && index > 0 ? [5, 5] : []
                        )
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            title: function(context) {
                                const periodData = breakdownData[context[0].dataIndex];
                                let dateRange, progressNote;
                                
                                if (breakdownType === 'monthly') {
                                    dateRange = `${periodData.monthStartStr} to ${periodData.monthEndStr}`;
                                    progressNote = periodData.isCurrentMonth ? ' - IN PROGRESS' : '';
                                } else {
                                    dateRange = `${periodData.weekStartStr} to ${periodData.weekEndStr}`;
                                    progressNote = periodData.isCurrentWeek ? ' - IN PROGRESS' : '';
                                }
                                
                                return `${context[0].label} (${dateRange})${progressNote}`;
                            },
                            label: function(context) {
                                const periodData = breakdownData[context.dataIndex];
                                const label = context.dataset.label || '';
                                
                                let inProgressNote;
                                if (breakdownType === 'monthly') {
                                    inProgressNote = periodData.isCurrentMonth ? ' (partial month)' : '';
                                } else {
                                    inProgressNote = periodData.isCurrentWeek ? ' (partial week)' : '';
                                }
                                
                                if (label === 'Support Hours Logged') {
                                    return `${label}: ${formatNumber(context.parsed.y)} hrs${inProgressNote}`;
                                } else if (label.includes('Open Tickets')) {
                                    const periodName = breakdownType === 'monthly' ? 'month' : 'week';
                                    return `${label}: ${context.parsed.y} (During this ${periodName})${inProgressNote}`;
                                }
                                return `${label}: ${context.parsed.y}${inProgressNote}`;
                            }
                        }
                    }
                },
                scales: {
                    y: {
                        position: 'left',
                        title: { display: true, text: 'Number of Tickets' },
                        beginAtZero: true
                    },
                    y1: {
                        position: 'right',
                        title: { display: true, text: 'Hours Logged' },
                        grid: { drawOnChartArea: false },
                        beginAtZero: true,
                        ticks: {
                            callback: function(value) {
                                return formatNumber(value) + 'h';
                            }
                        }
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log('✅ 30-day chart created');
    } catch (error) {
        console.error('❌ Error creating 30-day chart:', error);
        showChartError(chartId, 'Error loading chart');
    }
}

function updateDailyChart(dailyData, weekendMode) {
    console.log('📊 Updating daily chart with weekend mode:', weekendMode);
    
    if (!dailyData || dailyData.length === 0) {
        console.warn('⚠️ No daily data available');
        showChartError('thirtyDayChart', 'No daily activity data available');
        return;
    }
    
    // Use pre-calculated data from backend (no frontend filtering needed)
    let filteredData = dailyData;
    
    
    const chartId = 'thirtyDayChart';
    const ctx = document.getElementById(chartId);
    if (!ctx) return;
    
    if (chartInstances.thirtyDay) {
        chartInstances.thirtyDay.destroy();
    }
    
    // Debug the filtered data to see what we're working with
    filteredData.slice(-5).forEach(day => {
        console.log(`  ${day.dateStr} (${day.dayName}) - isToday: ${day.isToday}, isWeekend: ${day.isWeekend}`);
    });
    
    // Prepare daily chart data - use backend date info directly with CDT timezone awareness
    const dayLabels = filteredData.map((day, index) => {
        // Extract month/day from dateStr directly instead of creating new Date object
        const dateParts = day.dateStr.split('-'); // "2025-08-12" -> ["2025", "08", "12"]
        const monthDay = `${parseInt(dateParts[1])}/${parseInt(dateParts[2])}`;
        
        // Debug current day vs today check using local machine time
        const todayLocal = new Date();
        const todayLocalStr = `${todayLocal.getFullYear()}-${String(todayLocal.getMonth() + 1).padStart(2, '0')}-${String(todayLocal.getDate()).padStart(2, '0')}`;
        
        
        return day.isToday ? `${monthDay} (Today)` : monthDay;
    });
    
    const ticketsClosed = filteredData.map(day => day.closedTickets || 0);
    const hoursLogged = filteredData.map(day => day.hoursLogged || 0);
    const openTicketsData = filteredData.map(day => day.openTickets || 0);
    
    // Create styling arrays for current day and weekend distinction
    const closedBarColors = filteredData.map(day => {
        if (day.isToday) return 'rgba(220, 38, 38, 0.3)';
        if (day.isWeekend) return 'rgba(107, 114, 128, 0.6)'; // Grey for weekends
        return 'rgba(220, 38, 38, 0.6)'; // Red for weekdays
    });
    const closedBorderColors = filteredData.map(day => {
        if (day.isToday) return '#dc2626';
        if (day.isWeekend) return '#6b7280'; // Grey border for weekends
        return '#dc2626'; // Red border for weekdays
    });
    
    try {
        clearChartStates(chartId);
        chartInstances.thirtyDay = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: dayLabels,
                datasets: [
                    {
                        label: 'Tickets Closed (Daily)',
                        data: ticketsClosed,
                        backgroundColor: closedBarColors,
                        borderColor: closedBorderColors,
                        borderWidth: 2,
                        yAxisID: 'y'
                    },
                    {
                        label: 'Open Tickets (Daily)',
                        data: openTicketsData,
                        backgroundColor: 'rgba(52, 152, 219, 0.3)',
                        borderColor: '#dc2626',
                        type: 'line',
                        fill: false,
                        yAxisID: 'y',
                        tension: 0.1,
                        pointBackgroundColor: filteredData.map(day => 
                            day.isToday ? 'rgba(220, 38, 38, 0.5)' : '#dc2626'
                        ),
                        pointRadius: filteredData.map(day => 
                            day.isToday ? 6 : 3
                        )
                    },
                    {
                        label: 'Support Hours Logged (Daily)',
                        data: hoursLogged,
                        type: 'line',
                        backgroundColor: 'rgba(231, 76, 60, 0.1)',
                        borderColor: '#b91c1c',
                        fill: false,
                        yAxisID: 'y1',
                        tension: 0.1,
                        pointBackgroundColor: filteredData.map(day => 
                            day.isToday ? 'rgba(185, 28, 28, 0.5)' : '#b91c1c'
                        ),
                        pointRadius: filteredData.map(day => 
                            day.isToday ? 6 : 3
                        )
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'top' },
                    tooltip: {
                        backgroundColor: 'rgba(0, 0, 0, 0.8)',
                        callbacks: {
                            title: function(context) {
                                const dayData = filteredData[context[0].dataIndex];
                                const dayName = dayData.dayName || 'Unknown';
                                const progressNote = dayData.isToday ? ' - TODAY' : '';
                                return `${dayName} ${dayData.dateStr}${progressNote}`;
                            },
                            label: function(context) {
                                const dayData = filteredData[context.dataIndex];
                                const label = context.dataset.label || '';
                                const inProgressNote = dayData.isToday ? ' (partial day)' : '';
                                
                                if (label.includes('Hours')) {
                                    return `${label}: ${formatNumber(context.parsed.y)} hrs${inProgressNote}`;
                                }
                                return `${label}: ${context.parsed.y}${inProgressNote}`;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        ticks: {
                            maxRotation: 45,
                            font: { size: 10 }
                        }
                    },
                    y: {
                        position: 'left',
                        title: { display: true, text: 'Number of Tickets' },
                        beginAtZero: true
                    },
                    y1: {
                        position: 'right',
                        title: { display: true, text: 'Hours Logged' },
                        grid: { drawOnChartArea: false },
                        beginAtZero: true,
                        ticks: {
                            callback: function(value) {
                                return formatNumber(value) + 'h';
                            }
                        }
                    }
                },
                animation: { duration: 800 }
            }
        });
        
        console.log('✅ Daily chart created with', filteredData.length, 'days');
    } catch (error) {
        console.error('❌ Error creating daily chart:', error);
        showChartError(chartId, 'Error loading daily chart');
    }
}

function updateTableHeaders() {
    const timeframe = currentTimeframe;
    const isAllTime = timeframe === 'all';
    const monthsBack = timeframe.startsWith('months') ? parseInt(timeframe.replace('months', '')) : 0;
    
    // Update table title
    const tableTitle = document.getElementById('tableTitle');
    if (tableTitle) {
        if (isAllTime) {
            tableTitle.textContent = 'All-Time Support Agent Performance';
        } else {
            tableTitle.textContent = `Last ${monthsBack} Month${monthsBack > 1 ? 's' : ''} Support Agent Performance`;
        }
    }
    
    // Update column headers and tooltips
    const closedHeader = document.getElementById('closedTicketsHeader');
    const closedTooltip = document.getElementById('closedTicketsTooltip');
    const openHeader = document.getElementById('openTicketsHeader');
    const hoursHeader = document.getElementById('hoursHeader');
    
    if (closedHeader && closedTooltip) {
        if (isAllTime) {
            closedHeader.textContent = 'Tickets Closed';
            closedTooltip.innerHTML = '<strong>Tickets Closed</strong><br>Count of Freshdesk tickets with Status = "Closed" assigned to this agent. Primary measure of support performance.';
        } else {
            closedHeader.textContent = `Tickets Closed (${monthsBack}mo)`;
            closedTooltip.innerHTML = `<strong>Tickets Closed (Last ${monthsBack} Month${monthsBack > 1 ? 's' : ''})</strong><br>Count of tickets closed in the last ${monthsBack} month${monthsBack > 1 ? 's' : ''} (by Updated_at date). Shows recent resolution performance.`;
        }
    }
    
    if (openHeader) {
        openHeader.textContent = isAllTime ? 'Open Tickets' : 'Currently Open';
    }
    
    if (hoursHeader) {
        hoursHeader.textContent = isAllTime ? 'Support Hours' : `Hours Logged (${monthsBack}mo)`;
    }
}

function renderUnifiedTable(allTimeMetrics, thirtyDayMetrics) {
    console.log('📋 Rendering unified performance table...');
    
    const tableBody = document.getElementById('consultantTableBody');
    if (!tableBody) return;
    
    tableBody.innerHTML = '';
    
    const isAllTime = currentTimeframe === 'all';
    const metrics = isAllTime ? allTimeMetrics : (thirtyDayMetrics?.consultantBreakdown || []);
    
    if (!metrics || metrics.length === 0) {
        const row = document.createElement('tr');
        row.innerHTML = '<td colspan="7" style="text-align: center; color: #666;">No support ticket data available</td>';
        tableBody.appendChild(row);
        return;
    }
    
    metrics.forEach(consultant => {
        const row = document.createElement('tr');
        
        let typeEfficiency, closedTickets, openTickets, hours, hoursPerTicket;
        
        if (isAllTime) {
            // All-time data structure
            typeEfficiency = consultant.typeEfficiency || 0;
            closedTickets = consultant.ticketsClosed || 0;
            openTickets = consultant.ticketsOpen || 0;
            hours = consultant.billableHours || 0;
            hoursPerTicket = consultant.hoursPerTicket || 0;
        } else {
            // Time-range filtered data structure - use same field names as all-time
            typeEfficiency = consultant.typeEfficiency || 0;
            closedTickets = consultant.ticketsClosed || 0;
            openTickets = consultant.ticketsOpen || 0;
            hours = consultant.billableHours || 0;
            hoursPerTicket = consultant.hoursPerTicket || 0;
        }
        
        // Color coding for type efficiency: Green (efficient) = negative, Red (inefficient) = positive
        const efficiencyColor = typeEfficiency <= -10 ? '#6b7280' : 
                                typeEfficiency <= 10 ? '#9ca3af' : '#b91c1c';
        const efficiencyText = consultant.typeEfficiencyText || 'No Data';
        
        row.innerHTML = `
            <td><div class="consultant-name">${consultant.name}</div></td>
            <td><span class="score-badge">${closedTickets}</span></td>
            <td><span style="color: ${isAllTime ? '#666' : '#dc2626'}; font-weight: ${isAllTime ? 'normal' : '600'};">${openTickets}</span></td>
            <td>${formatNumber(hours)}</td>
            <td>${formatNumber(hoursPerTicket)}</td>
            <td>
                <div class="type-efficiency" style="color: ${efficiencyColor}; font-weight: 600;">
                    ${efficiencyText}
                </div>
                <small style="color: #666;">${consultant.dominantType || 'Unknown Type'}</small>
            </td>
            <td>${consultant.companyCount || consultant.companies?.length || 0}</td>
            <td>
                <button class="action-btn" onclick="viewConsultantDetails('${consultant.name}')">
                    <i class="fas fa-${isAllTime ? 'eye' : 'calendar-alt'}"></i> ${isAllTime ? 'View' : 'Details'}
                </button>
            </td>
        `;
        
        tableBody.appendChild(row);
    });
    
    setTimeout(setupSmartTooltips, 100);
    console.log('✅ Unified table rendered with', metrics.length, 'rows');
}

// render30DayTable function removed - using unified table
function render30DayTable_REMOVED(agentData) {
    console.log('📋 Rendering 30-day table with data:', agentData.length, 'agents');
    
    const tableBody = document.getElementById('thirtyDayTableBody');
    if (!tableBody) {
        console.error('❌ 30-day table body not found');
        return;
    }
    
    tableBody.innerHTML = '';
    
    if (!agentData || agentData.length === 0) {
        console.warn('⚠️ No 30-day agent data to display');
        const row = document.createElement('tr');
        row.innerHTML = '<td colspan="7" style="text-align: center; color: #666; padding: 2rem;">No 30-day activity data available<br><small>Data includes tickets closed in last 30 days and currently open tickets</small></td>';
        tableBody.appendChild(row);
        return;
    }
    
    console.log('📊 Sample 30-day data:', agentData.slice(0, 3));
    
    agentData.forEach((agent, index) => {
        const row = document.createElement('tr');
        
        const resolutionRate = agent.resolutionRate || 0;
        const resolutionColor = resolutionRate >= 80 ? '#6b7280' : 
                               resolutionRate >= 60 ? '#9ca3af' : '#b91c1c';
        
        // Add some debugging
        if (index < 3) {
            console.log(`📋 Rendering agent ${index + 1}:`, {
                name: agent.name,
                ticketsClosed: agent.ticketsClosed,
                openTickets: agent.openTickets,
                hoursLogged: agent.hoursLogged,
                avgHoursPerTicket: agent.avgHoursPerTicket,
                resolutionRate: agent.resolutionRate
            });
        }
        
        row.innerHTML = `
            <td><div class="consultant-name">${agent.name}</div></td>
            <td><span class="score-badge" style="background: linear-gradient(135deg, #6b7280, #27ae60);">${agent.ticketsClosed || 0}</span></td>
            <td><span style="color: #2c3e50; font-weight: 600;">${agent.openTickets || 0}</span></td>
            <td>${formatNumber(agent.hoursLogged || 0)}</td>
            <td>${formatNumber(agent.avgHoursPerTicket || 0)}</td>
            <td>
                <div class="efficiency-bar">
                    <div class="efficiency-fill" style="width: ${resolutionRate}%; background-color: ${resolutionColor}"></div>
                </div>
                <small>${formatNumber(resolutionRate)}%</small>
            </td>
            <td>
                <button class="action-btn" onclick="view30DayDetails('${agent.name}')">
                    <i class="fas fa-calendar-alt"></i> Details
                </button>
            </td>
        `;
        
        tableBody.appendChild(row);
    });
    
    setTimeout(setupSmartTooltips, 100);
    console.log('✅ 30-day table rendered with', agentData.length, 'rows');
}

// Top performers function removed - feature no longer needed

function viewConsultantDetails(consultantName) {
    const normalizedName = normalizeName(consultantName);
    console.log('👤 Viewing details for:', normalizedName);
    showSuccess(`Support ticket details for ${normalizedName} - Feature coming soon!`);
}

function view30DayDetails(agentName) {
    const normalizedName = normalizeName(agentName);
    console.log('📅 Viewing 30-day details for:', normalizedName);
    
    const agentData = thirtyDayData.find(agent => agent.name === agentName);
    if (agentData) {
        const message = `30-Day Summary for ${normalizedName}:\n\n` +
                       `📊 Tickets Closed: ${agentData.ticketsClosed}\n` +
                       `📋 Open Tickets: ${agentData.openTickets}\n` +
                       `⏰ Hours Logged: ${formatNumber(agentData.hoursLogged)}\n` +
                       `⚡ Avg Hours/Ticket: ${formatNumber(agentData.avgHoursPerTicket)}\n` +
                       `✅ Resolution Rate: ${formatNumber(agentData.resolutionRate)}%\n` +
                       `📈 Total Workload: ${agentData.totalWorkload || (agentData.ticketsClosed + agentData.openTickets)}\n` +
                       `📅 Avg Hours/Day: ${formatNumber(agentData.avgHoursPerDay || (agentData.hoursLogged / 30))}`;
        
        alert(message);
    } else {
        showSuccess(`30-day details for ${normalizedName} - Data not available`);
    }
}

function updateElement(id, content) {
    const element = document.getElementById(id);
    if (element) {
        element.textContent = content;
    }
}

function showLoading(show) {
    if (loadingOverlay) {
        loadingOverlay.style.display = show ? 'flex' : 'none';
    }
}

function showError(message) {
    if (errorMessage && document.getElementById('errorText')) {
        document.getElementById('errorText').textContent = message;
        errorMessage.style.display = 'flex';
        setTimeout(hideError, 5000);
    }
    console.error('❌ Error:', message);
}

function hideError() {
    if (errorMessage) {
        errorMessage.style.display = 'none';
    }
}

function showSuccess(message) {
    if (successMessage && document.getElementById('successText')) {
        document.getElementById('successText').textContent = message;
        successMessage.style.display = 'flex';
        setTimeout(() => {
            successMessage.style.display = 'none';
        }, 3000);
    }
    console.log('✅ Success:', message);
}

// Handle window resize
window.addEventListener('resize', () => {
    Object.values(chartInstances).forEach(chart => {
        if (chart && typeof chart.resize === 'function') {
            chart.resize();
        }
    });
    setTimeout(setupSmartTooltips, 100);
});

// Auto-refresh every 5 minutes
setInterval(() => {
    console.log('🔄 Auto-refreshing dashboard...');
    loadDashboardData();
}, 5 * 60 * 1000);

console.log('🎯 Dashboard JavaScript loaded successfully!');