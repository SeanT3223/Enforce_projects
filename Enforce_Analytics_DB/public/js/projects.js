// Global variables
let consultantData = [];
let chartInstances = {};
let currentTimeframe = 'all';
let currentConsultant = 'all';
let currentDataQuality = 'accurate';

// API Configuration - PROJECT ENDPOINTS
const API_URL = window.location.origin + '/api/projects';

// DOM Elements
const timeframeFilter = document.getElementById('timeframeFilter');
const consultantFilter = document.getElementById('consultantFilter');
const dataQualityFilter = document.getElementById('dataQualityFilter');
const refreshBtn = document.getElementById('refreshBtn');
const searchConsultant = document.getElementById('searchConsultant');
const sortBy = document.getElementById('sortBy');
const loadingOverlay = document.getElementById('loadingOverlay');
const errorMessage = document.getElementById('errorMessage');
const successMessage = document.getElementById('successMessage');

// Utility functions
function roundTo2Decimals(num) { return Math.round((num || 0) * 100) / 100; }
function formatNumber(num) { return roundTo2Decimals(num).toFixed(2); }

// NEW: Smart tooltip positioning function (same as dashboard.js)
function setupSmartTooltips() {
    console.log('🎯 PROJECT - Setting up smart tooltip positioning...');
    
    const tooltipContainers = document.querySelectorAll('.tooltip-container');
    
    tooltipContainers.forEach(container => {
        container.addEventListener('mouseenter', function() {
            const tooltip = this.querySelector('.tooltip');
            if (!tooltip) return;
            
            // Reset classes
            this.classList.remove('tooltip-below', 'tooltip-left', 'tooltip-right');
            
            // Get container position
            const containerRect = this.getBoundingClientRect();
            const tooltipRect = tooltip.getBoundingClientRect();
            
            // Check if we're too close to the top (within 150px of viewport top)
            if (containerRect.top < 150) {
                this.classList.add('tooltip-below');
                console.log('🔽 PROJECT Tooltip positioned below (too close to top)');
            }
            
            // Check if we're too close to the left edge
            else if (containerRect.left < 160) {
                this.classList.add('tooltip-left');
                console.log('👈 PROJECT Tooltip positioned left-aligned');
            }
            
            // Check if we're too close to the right edge
            else if (containerRect.right > window.innerWidth - 160) {
                this.classList.add('tooltip-right');
                console.log('👉 PROJECT Tooltip positioned right-aligned');
            }
            
            // For table headers, always position below
            if (this.closest('th')) {
                this.classList.add('tooltip-below');
                console.log('📋 PROJECT Table header tooltip positioned below');
            }
        });
    });
    
    console.log('✅ PROJECT Smart tooltip positioning setup complete for', tooltipContainers.length, 'tooltips');
}

// Initialize dashboard
document.addEventListener('DOMContentLoaded', () => {
    console.log('🚀 PROJECT Dashboard initializing...');
    setupEventListeners();
    setupSmartTooltips();
    loadDashboardData();
    loadConsultantList();
});

// Event listeners
function setupEventListeners() {
    timeframeFilter?.addEventListener('change', () => { 
        currentTimeframe = timeframeFilter.value; 
        console.log('📅 PROJECT Timeframe changed to:', currentTimeframe);
        loadDashboardData(); 
    });
    dataQualityFilter?.addEventListener('change', () => { 
        currentDataQuality = dataQualityFilter.value; 
        console.log('🎯 PROJECT Data quality changed to:', currentDataQuality);
        loadDashboardData(); 
    });
    consultantFilter?.addEventListener('change', () => { 
        currentConsultant = consultantFilter.value; 
        console.log('👤 PROJECT Consultant filter changed to:', currentConsultant);
        loadDashboardData(); 
    });
    refreshBtn?.addEventListener('click', handleRefresh);
    searchConsultant?.addEventListener('input', handleSearch);
    sortBy?.addEventListener('change', handleSort);
    document.getElementById('dismissError')?.addEventListener('click', hideError);
}

function handleRefresh() {
    console.log('🔄 PROJECT Refreshing dashboard...');
    refreshBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Refreshing...';
    Promise.all([loadDashboardData(), loadConsultantList()]).finally(() => {
        refreshBtn.innerHTML = '<i class="fas fa-sync-alt"></i> Refresh';
        showSuccess('Project dashboard refreshed!');
    });
}

function handleSearch() {
    const searchTerm = searchConsultant.value.toLowerCase();
    console.log('🔍 PROJECT Searching for:', searchTerm);
    const filteredData = consultantData.filter(consultant => 
        consultant.name.toLowerCase().includes(searchTerm)
    );
    renderProjectTable(filteredData);
}

function handleSort() {
    const sortField = sortBy.value;
    console.log('📊 PROJECT Sorting by:', sortField);
    const sortedData = [...consultantData].sort((a, b) => {
        if (sortField === 'name') return a.name.localeCompare(b.name);
        return b[sortField] - a[sortField];
    });
    renderProjectTable(sortedData);
}

// Load dashboard data
async function loadDashboardData() {
    try {
        showLoading(true);
        console.log('📊 PROJECT Loading dashboard data...');
        
        const response = await fetch(`${API_URL}/metrics?timeframe=${currentTimeframe}&consultant=${currentConsultant}&dataQuality=${currentDataQuality}`);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        
        const data = await response.json();
        console.log('✅ PROJECT Dashboard data loaded:', data);
        
        // Check debug info for active consultant logic
        if (data.debug && data.debug.activeConsultantLogic) {
            console.log('📈 PROJECT Active consultant filtering:', data.debug.activeConsultantLogic);
        }
        
        consultantData = data.metrics || [];
        
        updateMetricsCards(data.summary);
        updateCharts(data.metrics);
        updateProjectTableHeaders();
        renderProjectTable(data.metrics);
        // Top performers section removed
        
        // Re-setup tooltips after rendering new content
        setTimeout(setupSmartTooltips, 100);
        
        showLoading(false);
    } catch (error) {
        console.error('❌ Error loading PROJECT data:', error);
        showError('Failed to load project data: ' + error.message);
        showLoading(false);
    }
}

async function loadConsultantList() {
    try {
        console.log('👥 PROJECT Loading consultant list...');
        
        const response = await fetch(`${API_URL}/list`);
        if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
        
        const consultants = await response.json();
        console.log('✅ PROJECT Consultant list loaded:', consultants.length, 'consultants (60-day active filter, excluding TAM/VIP)');
        
        consultantFilter.innerHTML = '<option value="all">👥 All Consultants</option>';
        consultants.forEach(consultant => {
            const option = document.createElement('option');
            option.value = consultant;
            option.textContent = consultant;
            consultantFilter.appendChild(option);
        });
    } catch (error) {
        console.error('❌ Error loading PROJECT consultant list:', error);
    }
}

// Update UI components
function updateMetricsCards(summary) {
    console.log('📈 PROJECT Updating metrics cards...');
    if (!summary) return;
    updateElement('totalConsultants', summary.totalConsultants || 0);
    updateElement('totalTasksCompleted', formatNumber(summary.totalTasksCompleted || 0));
    updateElement('totalBillableHours', formatNumber(summary.totalBillableHours || 0));
    updateElement('averageEfficiency', formatNumber((summary.averageEfficiency || 0) * 100) + '%');
}

function updateCharts(metrics) {
    console.log('📊 PROJECT Updating charts...');
    if (!metrics || metrics.length === 0) {
        showChartError('topPerformersChart', 'No project data available');
        showChartError('efficiencyChart', 'No efficiency data available');
        return;
    }
    
    setTimeout(() => {
        updateTopPerformersChart(metrics.slice(0, 10));
        updateEfficiencyChart(metrics);
    }, 100);
}

function updateTopPerformersChart(topPerformers) {
    const ctx = document.getElementById('topPerformersChart');
    if (!ctx || !topPerformers || topPerformers.length === 0) return;
    
    if (chartInstances.topPerformers) chartInstances.topPerformers.destroy();
    
    const names = topPerformers.map(p => {
        const nameParts = p.name.split(' ');
        return nameParts.length > 1 ? `${nameParts[0]} ${nameParts[1][0]}.` : nameParts[0];
    });
    const scores = topPerformers.map(p => roundTo2Decimals(p.projectScore || p.taskCompletionScore || 0));
    
    try {
        chartInstances.topPerformers = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: names,
                datasets: [{
                    label: 'Project Score',
                    data: scores,
                    backgroundColor: ['#dc2626', '#b91c1c', '#991b1b', '#6b7280', '#4b5563', '#374151', '#1f2937', '#111827', '#9ca3af', '#e5e7eb'],
                    borderRadius: 4
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true } }
            }
        });
        console.log('✅ PROJECT Top performers chart created');
    } catch (error) {
        console.error('❌ PROJECT Error creating top performers chart:', error);
        showChartError('topPerformersChart', 'Error loading chart');
    }
}

function updateEfficiencyChart(metrics) {
    const ctx = document.getElementById('efficiencyChart');
    if (!ctx) return;
    
    if (chartInstances.efficiency) chartInstances.efficiency.destroy();
    
    const filteredMetrics = metrics.filter(m => m.hoursPerTask > 0 && m.efficiencyRatio > 0).slice(0, 20);
    if (filteredMetrics.length === 0) {
        showChartError('efficiencyChart', 'No efficiency data available');
        return;
    }
    
    try {
        chartInstances.efficiency = new Chart(ctx, {
            type: 'scatter',
            data: {
                datasets: [{
                    label: 'Project Efficiency',
                    data: filteredMetrics.map(consultant => ({
                        x: roundTo2Decimals(consultant.hoursPerTask),
                        y: roundTo2Decimals(consultant.efficiencyRatio * 100),
                        consultant: consultant.name
                    })),
                    backgroundColor: 'rgba(52, 152, 219, 0.6)',
                    borderColor: '#dc2626'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { title: { display: true, text: 'Hours per Task' } },
                    y: { title: { display: true, text: 'Efficiency (%)' } }
                }
            }
        });
        console.log('✅ PROJECT Efficiency chart created');
    } catch (error) {
        console.error('❌ PROJECT Error creating efficiency chart:', error);
        showChartError('efficiencyChart', 'Error loading chart');
    }
}

function updateProjectTableHeaders() {
    const timeframe = currentTimeframe;
    const isAllTime = timeframe === 'all';
    const monthsBack = timeframe.startsWith('months') ? parseInt(timeframe.replace('months', '')) : 0;
    
    // Update table title
    const tableTitle = document.getElementById('tableTitle');
    if (tableTitle) {
        if (isAllTime) {
            tableTitle.textContent = 'All-Time Project Consultant Performance';
        } else {
            tableTitle.textContent = `Last ${monthsBack} Month${monthsBack > 1 ? 's' : ''} Project Performance`;
        }
    }
}

function renderProjectTable(metrics) {
    console.log('📋 PROJECT Rendering consultant table...');
    const tableBody = document.getElementById('consultantTableBody');
    if (!tableBody) return;
    
    tableBody.innerHTML = '';
    if (!metrics || metrics.length === 0) {
        const timeframeText = currentTimeframe === 'all' ? 'all time' : 
            currentTimeframe.startsWith('months') ? `last ${currentTimeframe.replace('months', '')} month(s)` : 'selected timeframe';
        tableBody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: #666;">No project data available for ${timeframeText} (60-day active filter, TAM/VIP excluded)</td></tr>`;
        return;
    }
    
    metrics.forEach(consultant => {
        const efficiencyPercent = roundTo2Decimals(consultant.efficiencyRatio * 100);
        const row = document.createElement('tr');
        
        row.innerHTML = `
            <td><div class="consultant-name">${consultant.name}</div></td>
            <td><span class="score-badge">${formatNumber(consultant.projectScore || consultant.taskCompletionScore || 0)}</span></td>
            <td>${formatNumber(consultant.tasksCompleted || 0)}</td>
            <td>${consultant.tasksAssigned || 0}</td>
            <td>${formatNumber(consultant.tasksOwned || 0)}</td>
            <td>${formatNumber(consultant.billableHours || 0)}</td>
            <td>${formatNumber(consultant.hoursPerTask || 0)}</td>
            <td>${formatNumber(efficiencyPercent)}%</td>
            <td>${consultant.projectCount || 0}</td>
            <td><button class="action-btn" onclick="viewConsultantDetails('${consultant.name}')"><i class="fas fa-eye"></i> View</button></td>
        `;
        
        tableBody.appendChild(row);
    });
    
    // Re-setup tooltips after table is rendered
    setTimeout(setupSmartTooltips, 100);
    
    console.log('✅ PROJECT Consultant table rendered with', metrics.length, 'rows (60-day active filter)');
}

// Helper functions
function viewConsultantDetails(consultantName) {
    console.log('👤 PROJECT Viewing details for:', consultantName);
    showSuccess(`Project details for ${consultantName} - Feature coming soon!`);
}

function updateElement(id, content) {
    const element = document.getElementById(id);
    if (element) element.textContent = content;
}

function showLoading(show) {
    if (loadingOverlay) loadingOverlay.style.display = show ? 'flex' : 'none';
}

function showError(message) {
    if (errorMessage && document.getElementById('errorText')) {
        document.getElementById('errorText').textContent = message;
        errorMessage.style.display = 'flex';
        setTimeout(hideError, 5000);
    }
    console.error('❌ PROJECT Error:', message);
}

function hideError() {
    if (errorMessage) errorMessage.style.display = 'none';
}

function showSuccess(message) {
    if (successMessage && document.getElementById('successText')) {
        document.getElementById('successText').textContent = message;
        successMessage.style.display = 'flex';
        setTimeout(() => successMessage.style.display = 'none', 3000);
    }
    console.log('✅ PROJECT Success:', message);
}

function showChartError(chartId, message) {
    const canvas = document.getElementById(chartId);
    if (canvas && canvas.parentElement) {
        const wrapper = canvas.parentElement;
        const errorDiv = document.createElement('div');
        errorDiv.className = 'chart-error';
        errorDiv.innerHTML = `<i class="fas fa-exclamation-triangle"></i>&nbsp;&nbsp;${message}`;
        wrapper.appendChild(errorDiv);
        canvas.style.display = 'none';
    }
}

// Handle window resize to redraw charts and reposition tooltips
window.addEventListener('resize', () => {
    Object.values(chartInstances).forEach(chart => {
        if (chart && typeof chart.resize === 'function') {
            chart.resize();
        }
    });
    
    // Re-setup tooltips on resize
    setTimeout(setupSmartTooltips, 100);
});

// Auto-refresh data every 5 minutes
setInterval(() => {
    console.log('🔄 PROJECT Auto-refreshing dashboard data...');
    loadDashboardData();
}, 5 * 60 * 1000);

console.log('🎯 PROJECT Dashboard JavaScript loaded successfully!');