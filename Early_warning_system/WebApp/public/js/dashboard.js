// Early Warning System Dashboard JavaScript

let allProjects = [];
let currentFilter = 'ALL';
let currentBusinessGroup = 'ALL';

// Initialize dashboard when page loads
document.addEventListener('DOMContentLoaded', function() {
    console.log('Early Warning System Dashboard initializing...');
    loadBusinessGroups();
    loadDashboardData();
    setupEventListeners();

    // Auto-refresh every 5 minutes
    setInterval(refreshData, 5 * 60 * 1000);
});

// Setup event listeners
function setupEventListeners() {
    // Filter radio buttons
    const filterInputs = document.querySelectorAll('input[name="warningFilter"]');
    filterInputs.forEach(input => {
        input.addEventListener('change', function() {
            currentFilter = this.value;
            filterProjects();
        });
    });

    // Business group dropdown
    const businessGroupSelect = document.getElementById('business-group-filter');
    if (businessGroupSelect) {
        businessGroupSelect.addEventListener('change', function() {
            currentBusinessGroup = this.value;
            filterProjects();
        });
    }
}

// Load dashboard data
async function loadDashboardData() {
    showLoading(true);
    try {
        console.log('Fetching dashboard data...');
        
        // Fetch dashboard statistics
        const dashboardResponse = await fetch('/api/projects/dashboard');
        const dashboardData = await dashboardResponse.json();
        
        // Fetch all project warnings
        const warningsResponse = await fetch('/api/projects/warnings');
        const warningsData = await warningsResponse.json();
        
        if (dashboardData.success && warningsData.success) {
            allProjects = warningsData.projects;
            updateDashboardSummary(dashboardData.dashboard.summary);
            displayProjects(allProjects);
            updateLastUpdated();
            console.log(`Loaded ${allProjects.length} projects`);
        } else {
            throw new Error('Failed to load dashboard data');
        }
        
    } catch (error) {
        console.error('Error loading dashboard data:', error);
        showError('Failed to load dashboard data. Please check your connection and try again.');
    } finally {
        showLoading(false);
    }
}

// Update dashboard summary cards
function updateDashboardSummary(summary) {
    document.getElementById('total-count').textContent = summary.total_projects || 0;
    document.getElementById('critical-count').textContent = summary.critical_count || 0;
    document.getElementById('danger-count').textContent = summary.danger_count || 0;
    document.getElementById('warning-count').textContent = summary.warning_count || 0;
    document.getElementById('attention-count').textContent = summary.attention_count || 0;
    document.getElementById('normal-count').textContent = summary.normal_count || 0;
    
    // Add click events to summary cards
    addSummaryCardListeners();
}

// Add click listeners to summary cards
function addSummaryCardListeners() {
    const cards = [
        { element: document.querySelector('.critical-card'), filter: 'CRITICAL' },
        { element: document.querySelector('.danger-card'), filter: 'DANGER' },
        { element: document.querySelector('.warning-card'), filter: 'WARNING' },
        { element: document.querySelector('.attention-card'), filter: 'ATTENTION' },
        { element: document.querySelector('.normal-card'), filter: 'NORMAL' },
        { element: document.querySelector('.total-card'), filter: 'ALL' }
    ];
    
    cards.forEach(card => {
        if (card.element) {
            card.element.style.cursor = 'pointer';
            card.element.addEventListener('click', () => {
                document.getElementById(`filter-${card.filter.toLowerCase()}`).checked = true;
                currentFilter = card.filter;
                filterProjects();
            });
        }
    });
}

// Display projects in table
function displayProjects(projects) {
    const tbody = document.getElementById('projects-tbody');
    tbody.innerHTML = '';
    
    if (projects.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center text-muted py-4">
                    <i class="fas fa-inbox fa-2x mb-2 d-block"></i>
                    No projects found matching the current filter.
                </td>
            </tr>
        `;
        return;
    }
    
    projects.forEach(project => {
        const row = createProjectRow(project);
        tbody.appendChild(row);
    });
    
    document.getElementById('filtered-count').textContent = projects.length;
}

// Create a table row for a project
function createProjectRow(project) {
    const tr = document.createElement('tr');
    
    const warningClass = getWarningClass(project.warning_level);
    const progressClass = getProgressClass(project.warning_level);
    const usagePercentage = parseFloat(project.usage_percentage) || 0;
    const hoursRemaining = parseFloat(project.hours_remaining) || 0;
    const hoursBilled = parseFloat(project.Hours_billed || 0);
    const hoursBudget = parseFloat(project.Hours_budget || 0);
    const totalTasks = parseInt(project.total_tasks) || 0;
    const completedTasks = parseInt(project.completed_tasks) || 0;
    const completionPercentage = parseFloat(project.completion_percentage) || 0;
    const timelinePercentage = parseFloat(project.timeline_percentage);
    const startDate = project.start_date;
    const endDate = project.end_date;
    
    tr.innerHTML = `
        <td>
            <span class="badge warning-badge ${warningClass}">
                ${getWarningIcon(project.warning_level)} ${getWarningText(project.warning_level)}
            </span>
        </td>
        <td>
            ${project.status ?
                `<span class="badge ${getStatusColor(project.status)}" style="font-size: 0.8rem; padding: 4px 8px;">
                    ${escapeHtml(project.status)}
                </span>` :
                '<span class="badge bg-light text-muted" style="font-size: 0.8rem; padding: 4px 8px;">N/A</span>'
            }
        </td>
        <td>
            <div class="fw-bold">${escapeHtml(project.Project_name)}</div>
            <small class="text-muted">ID: ${project.Project_id}</small>
        </td>
        <td>
            <div class="hours-display">
                <strong>${hoursBilled.toFixed(1)}h</strong> / ${hoursBudget.toFixed(1)}h
                <div class="remaining-hours">
                    ${hoursRemaining >= 0 ? '+' : ''}${hoursRemaining.toFixed(1)}h remaining
                </div>
            </div>
        </td>
        <td style="width: 180px;">
            ${project.warning_level === 'REQUIRES_ESTIMATES' ? 
                '<div class="text-center"><span class="badge bg-warning text-dark">Requires Estimates</span></div>' :
                `<div class="progress-container">
                    <div class="progress mb-1">
                        <div class="progress-bar ${progressClass}" role="progressbar" 
                             style="width: ${Math.min(usagePercentage, 100)}%" 
                             aria-valuenow="${usagePercentage}" 
                             aria-valuemin="0" 
                             aria-valuemax="100">
                        </div>
                    </div>
                    <small class="text-muted">${usagePercentage}% used</small>
                </div>`
            }
        </td>
        <td style="width: 150px;">
            ${totalTasks > 0 ? 
                `<div class="task-progress">
                    <div class="progress mb-1">
                        <div class="progress-bar bg-success" role="progressbar" 
                             style="width: ${completionPercentage}%" 
                             aria-valuenow="${completionPercentage}" 
                             aria-valuemin="0" 
                             aria-valuemax="100">
                        </div>
                    </div>
                    <small class="text-muted">${completedTasks}/${totalTasks} tasks (${completionPercentage}%)</small>
                </div>` :
                '<div class="text-center"><span class="badge bg-light text-muted">No tasks</span></div>'
            }
        </td>
        <td style="width: 150px;">
            ${!isNaN(timelinePercentage) && startDate && endDate ? 
                `<div class="timeline-progress">
                    <div class="progress mb-1">
                        <div class="progress-bar ${getTimelineProgressClass(timelinePercentage)}" role="progressbar" 
                             style="width: ${timelinePercentage}%" 
                             aria-valuenow="${timelinePercentage}" 
                             aria-valuemin="0" 
                             aria-valuemax="100">
                        </div>
                    </div>
                    <small class="text-muted">${timelinePercentage}% elapsed</small>
                    <div class="timeline-dates">${formatDateRange(startDate, endDate)}</div>
                </div>` :
                startDate || endDate ? 
                    `<div class="text-center timeline-partial">
                        <small class="text-muted">${formatDateRange(startDate, endDate)}</small>
                        <div><span class="badge bg-warning text-dark">Partial dates</span></div>
                    </div>` :
                    '<div class="text-center"><span class="badge bg-light text-muted">No timeline</span></div>'
            }
        </td>
    `;
    
    // Add click event to show project details
    tr.style.cursor = 'pointer';
    tr.addEventListener('click', () => showProjectDetails(project.Project_id));
    
    return tr;
}

// Load business groups for dropdown
async function loadBusinessGroups() {
    try {
        const response = await fetch('/api/projects/business-groups');
        const data = await response.json();

        if (data.success && data.business_groups) {
            const select = document.getElementById('business-group-filter');
            if (select) {
                // Clear existing options except "All"
                select.innerHTML = '<option value="ALL">All Business Groups</option>';

                // Add business groups
                data.business_groups.forEach(group => {
                    const option = document.createElement('option');
                    option.value = group;
                    option.textContent = group;
                    select.appendChild(option);
                });

                console.log(`Loaded ${data.business_groups.length} business groups`);
            }
        }
    } catch (error) {
        console.error('Error loading business groups:', error);
    }
}

// Filter projects based on current filter
function filterProjects() {
    let filteredProjects = allProjects;

    // Filter by warning level
    if (currentFilter !== 'ALL') {
        filteredProjects = filteredProjects.filter(project =>
            project.warning_level === currentFilter
        );
    }

    // Filter by business group
    if (currentBusinessGroup !== 'ALL') {
        filteredProjects = filteredProjects.filter(project =>
            project.Business_Group === currentBusinessGroup
        );
    }

    displayProjects(filteredProjects);
    console.log(`Filtered to ${filteredProjects.length} projects (Warning: ${currentFilter}, Group: ${currentBusinessGroup})`);
}

// Show project details modal
async function showProjectDetails(projectId) {
    try {
        const response = await fetch(`/api/projects/${projectId}`);
        const data = await response.json();
        
        if (data.success) {
            const project = data.project;
            const usagePercentage = parseFloat(project.usage_percentage) || 0;
            const hoursRemaining = parseFloat(project.hours_remaining) || 0;
            const totalTasks = parseInt(project.total_tasks) || 0;
            const completedTasks = parseInt(project.completed_tasks) || 0;
            const completionPercentage = parseFloat(project.completion_percentage) || 0;
            const timelinePercentage = parseFloat(project.timeline_percentage);
            const startDate = project.start_date;
            const endDate = project.end_date;
            const warningClass = getWarningClass(project.warning_level);
            
            document.getElementById('modal-body').innerHTML = `
                <div class="modal-header-info mb-4">
                    <div class="row">
                        <div class="col-md-8">
                            <h4 class="mb-1">${escapeHtml(project.Project_name)}</h4>
                            <p class="text-muted mb-0">Project ID: ${project.Project_id}</p>
                            ${project.status ?
                                `<p class="mt-2 mb-0">
                                    <span class="badge ${getStatusColor(project.status)}">
                                        Status: ${escapeHtml(project.status)}
                                    </span>
                                </p>` : ''
                            }
                        </div>
                        <div class="col-md-4 text-end">
                            <span class="badge warning-badge ${warningClass} fs-6">
                                ${getWarningIcon(project.warning_level)} ${getWarningText(project.warning_level)}
                            </span>
                        </div>
                    </div>
                </div>
                
                <div class="row g-4">
                    <div class="col-md-4">
                        <div class="metric-card">
                            <h6><i class="fas fa-clock text-primary"></i> Hour Tracking</h6>
                            <div class="metric-value mb-2">
                                <strong>${parseFloat(project.Hours_billed || 0).toFixed(1)}h</strong> / ${parseFloat(project.Hours_budget || 0).toFixed(1)}h
                            </div>
                            <div class="progress mb-2" style="height: 20px;">
                                <div class="progress-bar ${getProgressClass(project.warning_level)}" role="progressbar" 
                                     style="width: ${Math.min(usagePercentage, 100)}%" 
                                     aria-valuenow="${usagePercentage}" 
                                     aria-valuemin="0" 
                                     aria-valuemax="100">
                                    ${usagePercentage}%
                                </div>
                            </div>
                            <small>
                                ${hoursRemaining >= 0 ? '+' : ''}${hoursRemaining.toFixed(1)}h remaining
                            </small>
                        </div>
                    </div>
                    
                    <div class="col-md-4">
                        <div class="metric-card">
                            <h6><i class="fas fa-tasks text-success"></i> Task Progress</h6>
                            ${totalTasks > 0 ? `
                                <div class="metric-value mb-2">
                                    <strong>${completedTasks}</strong> / ${totalTasks} tasks
                                </div>
                                <div class="progress mb-2" style="height: 20px;">
                                    <div class="progress-bar bg-success" role="progressbar" 
                                         style="width: ${completionPercentage}%" 
                                         aria-valuenow="${completionPercentage}" 
                                         aria-valuemin="0" 
                                         aria-valuemax="100">
                                        ${completionPercentage}%
                                    </div>
                                </div>
                                <small class="text-muted">${completionPercentage}% completed</small>
                            ` : `
                                <div class="metric-value mb-2">No tasks</div>
                                <p class="text-muted small">No tasks found for this project</p>
                            `}
                        </div>
                    </div>
                    
                    <div class="col-md-4">
                        <div class="metric-card">
                            <h6><i class="fas fa-calendar-alt text-info"></i> Timeline</h6>
                            ${!isNaN(timelinePercentage) && startDate && endDate ? `
                                <div class="metric-value mb-2">${timelinePercentage}% elapsed</div>
                                <div class="progress mb-2" style="height: 20px;">
                                    <div class="progress-bar ${getTimelineProgressClass(timelinePercentage)}" role="progressbar" 
                                         style="width: ${timelinePercentage}%" 
                                         aria-valuenow="${timelinePercentage}" 
                                         aria-valuemin="0" 
                                         aria-valuemax="100">
                                    </div>
                                </div>
                                <small class="text-muted">${formatDateRange(startDate, endDate)}</small>
                            ` : `
                                <div class="metric-value mb-2">
                                    ${startDate || endDate ? formatDateRange(startDate, endDate) : 'No timeline'}
                                </div>
                                <p class="text-muted small">
                                    ${startDate || endDate ? 'Partial timeline data' : 'No timeline data available'}
                                </p>
                            `}
                        </div>
                    </div>
                </div>
                
                ${project.warning_level !== 'REQUIRES_ESTIMATES' ? `
                    <div class="alert alert-${getAlertClass(project.warning_level)} mt-4">
                        <strong>${getWarningMessage(project.warning_level, usagePercentage)}</strong>
                    </div>
                ` : `
                    <div class="alert alert-warning mt-4">
                        <strong>📊 REQUIRES ESTIMATES: This project has billed hours but no budget estimates - please add time estimates</strong>
                    </div>
                `}
            `;

            // Get or create modal instance (reuse existing instance to avoid duplicates)
            const modalElement = document.getElementById('projectModal');
            let modal = bootstrap.Modal.getInstance(modalElement);
            if (!modal) {
                modal = new bootstrap.Modal(modalElement);
            }
            modal.show();
        } else {
            showError('Failed to load project details');
        }
    } catch (error) {
        console.error('Error loading project details:', error);
        showError('Failed to load project details');
    }
}

// Utility functions
function getWarningClass(warningLevel) {
    const classes = {
        'CRITICAL': 'warning-critical',
        'DANGER': 'warning-danger',
        'WARNING': 'warning-warning',
        'ATTENTION': 'warning-attention',
        'NORMAL': 'warning-normal',
        'REQUIRES_ESTIMATES': 'warning-estimates'
    };
    return classes[warningLevel] || 'warning-normal';
}

function getProgressClass(warningLevel) {
    const classes = {
        'CRITICAL': 'progress-critical',
        'DANGER': 'progress-danger',
        'WARNING': 'progress-warning',
        'ATTENTION': 'progress-attention',
        'NORMAL': 'progress-normal'
    };
    return classes[warningLevel] || 'progress-normal';
}

function getTextClass(warningLevel) {
    const classes = {
        'CRITICAL': 'text-critical',
        'DANGER': 'text-danger',
        'WARNING': 'text-warning',
        'ATTENTION': 'text-attention',
        'NORMAL': 'text-normal'
    };
    return classes[warningLevel] || 'text-normal';
}

function getWarningIcon(warningLevel) {
    const icons = {
        'CRITICAL': '<i class="fas fa-fire-extinguisher"></i>',
        'DANGER': '<i class="fas fa-exclamation-triangle"></i>',
        'WARNING': '<i class="fas fa-exclamation-circle"></i>',
        'ATTENTION': '<i class="fas fa-eye"></i>',
        'NORMAL': '<i class="fas fa-check-circle"></i>',
        'REQUIRES_ESTIMATES': '<i class="fas fa-calculator"></i>'
    };
    return icons[warningLevel] || '<i class="fas fa-question-circle"></i>';
}

function getWarningText(warningLevel) {
    const texts = {
        'CRITICAL': 'Critical',
        'DANGER': 'Danger',
        'WARNING': 'Warning',
        'ATTENTION': 'Attention',
        'NORMAL': 'Normal',
        'REQUIRES_ESTIMATES': 'Needs Estimates'
    };
    return texts[warningLevel] || 'Unknown';
}

function getAlertClass(warningLevel) {
    const classes = {
        'CRITICAL': 'danger',
        'DANGER': 'warning',
        'WARNING': 'warning',
        'ATTENTION': 'info',
        'NORMAL': 'success',
        'REQUIRES_ESTIMATES': 'warning'
    };
    return classes[warningLevel] || 'secondary';
}

function getWarningMessage(warningLevel, percentage) {
    const messages = {
        'CRITICAL': `🚨 CRITICAL: This project has exceeded its budget by ${(percentage - 100).toFixed(1)}%`,
        'DANGER': `🔴 DANGER: This project is at ${percentage}% of budget and approaching the limit`,
        'WARNING': `🟠 WARNING: This project is at ${percentage}% of budget - monitor closely`,
        'ATTENTION': `🟡 ATTENTION: This project is at ${percentage}% of budget - watch for overruns`,
        'NORMAL': `✅ NORMAL: This project is at ${percentage}% of budget - within safe limits`,
        'REQUIRES_ESTIMATES': `📊 REQUIRES ESTIMATES: This project has billed hours but no budget estimates - please add time estimates`
    };
    return messages[warningLevel] || `Project is at ${percentage}% of budget`;
}

function getStatusColor(status) {
    if (!status) return 'bg-light text-muted';

    const statusLower = status.toLowerCase();

    // Map common Kantata status values to Bootstrap badge colors
    if (statusLower.includes('active') || statusLower.includes('in progress') || statusLower.includes('started')) {
        return 'bg-success text-white';
    } else if (statusLower.includes('not started') || statusLower.includes('pending')) {
        return 'bg-secondary text-white';
    } else if (statusLower.includes('on hold') || statusLower.includes('paused')) {
        return 'bg-warning text-dark';
    } else if (statusLower.includes('complete') || statusLower.includes('closed') || statusLower.includes('done')) {
        return 'bg-primary text-white';
    } else if (statusLower.includes('cancelled') || statusLower.includes('canceled')) {
        return 'bg-danger text-white';
    } else {
        return 'bg-info text-white';
    }
}

// Show/hide loading overlay
function showLoading(show) {
    const overlay = document.getElementById('loading-overlay');
    overlay.style.display = show ? 'flex' : 'none';
}

// Show error message
function showError(message) {
    const alertDiv = document.createElement('div');
    alertDiv.className = 'alert alert-danger alert-dismissible fade show';
    alertDiv.innerHTML = `
        <i class="fas fa-exclamation-circle"></i>
        <strong>Error:</strong> ${message}
        <button type="button" class="btn-close" data-bs-dismiss="alert"></button>
    `;
    
    document.querySelector('.container-fluid').insertBefore(alertDiv, document.querySelector('.row'));
    
    // Auto-dismiss after 5 seconds
    setTimeout(() => {
        if (alertDiv.parentNode) {
            alertDiv.remove();
        }
    }, 5000);
}

// Update last updated timestamp
function updateLastUpdated() {
    const now = new Date();
    document.getElementById('last-updated').textContent = 
        `Last Updated: ${now.toLocaleDateString()} ${now.toLocaleTimeString()}`;
}

// Refresh data function
function refreshData() {
    console.log('Refreshing dashboard data...');
    loadDashboardData();
}

// Escape HTML to prevent XSS
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Get timeline progress color class
function getTimelineProgressClass(percentage) {
    if (percentage >= 100) return 'bg-info';     // Blue for completed/overdue
    if (percentage >= 75) return 'bg-warning';   // Yellow for near end
    if (percentage >= 50) return 'bg-primary';   // Blue for mid-project
    return 'bg-success';                         // Green for early stage
}

// Format date range for display
function formatDateRange(startDate, endDate) {
    const formatDate = (dateStr) => {
        if (!dateStr) return 'N/A';
        try {
            return new Date(dateStr).toLocaleDateString('en-US', { 
                month: 'short', 
                day: 'numeric',
                year: 'numeric'
            });
        } catch {
            return dateStr;
        }
    };
    
    return `${formatDate(startDate)} - ${formatDate(endDate)}`;
}

// Debug function
window.debugDashboard = function() {
    console.log('Dashboard Debug Info:', {
        totalProjects: allProjects.length,
        currentFilter: currentFilter,
        lastUpdated: document.getElementById('last-updated').textContent
    });
};