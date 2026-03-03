// Fetch and display projects with sponsor call information
async function loadProjects() {
    const loadingEl = document.getElementById('loading');
    const errorEl = document.getElementById('error');
    const summaryContainer = document.getElementById('summary-container');
    const projectsContainer = document.getElementById('projects-container');

    try {
        // Fetch summary data
        const summaryResponse = await fetch('/api/summary');
        if (!summaryResponse.ok) throw new Error('Failed to fetch summary');
        const summaryData = await summaryResponse.json();

        // Fetch projects data
        const projectsResponse = await fetch('/api/projects');
        if (!projectsResponse.ok) throw new Error('Failed to fetch projects');
        const projectsByBG = await projectsResponse.json();

        // Hide loading
        loadingEl.style.display = 'none';

        // Display summary
        displaySummary(summaryData, summaryContainer);

        // Display projects
        displayProjects(projectsByBG, projectsContainer);

    } catch (error) {
        console.error('Error loading data:', error);
        loadingEl.style.display = 'none';
        errorEl.textContent = 'Error loading projects: ' + error.message;
        errorEl.style.display = 'block';
    }
}

function displaySummary(summaryData, container) {
    container.innerHTML = '';
    container.style.display = 'grid';

    // Convert summary object to array and sort
    const summaryArray = Object.entries(summaryData).map(([bgName, stats]) => ({
        bgName,
        ...stats
    })).sort((a, b) => a.bgName.localeCompare(b.bgName));

    summaryArray.forEach(bg => {
        const card = document.createElement('div');
        card.className = 'summary-card';

        const overdueClass = bg.overdue > 0 ? 'stat-danger' : '';
        const upcomingClass = bg.upcoming > 0 ? 'stat-warning' : '';
        const upToDateClass = bg.upToDate > 0 ? 'stat-success' : '';

        card.innerHTML = `
            <h3>${bg.bgName}</h3>
            <div class="stat">Total Projects: <span class="stat-value">${bg.total}</span></div>
            <div class="stat ${overdueClass}">Overdue: <span class="stat-value">${bg.overdue}</span></div>
            <div class="stat ${upcomingClass}">Upcoming: <span class="stat-value">${bg.upcoming}</span></div>
            <div class="stat ${upToDateClass}">Up to Date: <span class="stat-value">${bg.upToDate}</span></div>
            <div class="stat">No Date Info: <span class="stat-value">${bg.noDate}</span></div>
        `;

        container.appendChild(card);
    });
}

function displayProjects(projectsByBG, container) {
    container.innerHTML = '';

    // Sort business groups alphabetically
    const sortedBGs = Object.keys(projectsByBG).sort();

    sortedBGs.forEach(bgName => {
        const projects = projectsByBG[bgName];

        const bgSection = document.createElement('div');
        bgSection.className = 'business-group';

        const header = document.createElement('div');
        header.className = 'bg-header';

        // Calculate statistics for this business group
        const overdueCount = projects.filter(p => p.sponsor_call_status === 'Overdue').length;
        const upcomingCount = projects.filter(p => p.sponsor_call_status === 'Upcoming').length;
        const upToDateCount = projects.filter(p => p.sponsor_call_status === 'Up to Date').length;

        header.innerHTML = `
            <span>${bgName}</span>
            <span class="bg-stats">
                ${projects.length} Projects |
                <span class="status-badge overdue">${overdueCount} Overdue</span>
                <span class="status-badge upcoming">${upcomingCount} Upcoming</span>
                <span class="status-badge up-to-date">${upToDateCount} Up to Date</span>
            </span>
        `;

        const table = document.createElement('table');
        table.className = 'projects-table';
        table.innerHTML = `
            <thead>
                <tr>
                    <th>Project Name</th>
                    <th>Type</th>
                    <th>Period Start</th>
                    <th>Period End</th>
                    <th>Sponsor Call Due</th>
                    <th>Last Call</th>
                    <th>Status</th>
                    <th>Days</th>
                </tr>
            </thead>
            <tbody>
                ${projects.map(project => createProjectRow(project)).join('')}
            </tbody>
        `;

        bgSection.appendChild(header);
        bgSection.appendChild(table);
        container.appendChild(bgSection);
    });
}

function createProjectRow(project) {
    const statusClass = getStatusClass(project.sponsor_call_status);
    const daysText = getDaysText(project);
    const projectType = project.is_vip_mas ? 'VIP/MAS' : 'Standard';

    // Determine which dates to show based on project type
    // For VIP/MAS: ONLY use contract dates (custom fields)
    // For others: Use project start/end dates
    const periodStart = project.is_vip_mas
        ? project.current_contract_start
        : project.start_date;
    const periodEnd = project.is_vip_mas
        ? project.current_contract_end
        : project.end_date;

    return `
        <tr class="${statusClass}">
            <td class="project-name">${escapeHtml(project.Project_name)}</td>
            <td class="project-type">${projectType}</td>
            <td class="date-cell">${formatDate(periodStart)}</td>
            <td class="date-cell">${formatDate(periodEnd)}</td>
            <td class="date-cell">${formatDate(project.sponsor_call_due_date)}</td>
            <td class="date-cell">${formatDate(project.last_sponsor_call)}</td>
            <td class="status-cell">
                <span class="status-badge ${statusClass}">${project.sponsor_call_status}</span>
            </td>
            <td class="days-cell">${daysText}</td>
        </tr>
    `;
}

function getStatusClass(status) {
    switch (status) {
        case 'Overdue':
            return 'overdue';
        case 'Upcoming':
            return 'upcoming';
        case 'Up to Date':
            return 'up-to-date';
        case 'Scheduled':
            return 'scheduled';
        default:
            return '';
    }
}

function getDaysText(project) {
    if (project.days_overdue === null || project.days_overdue === undefined) {
        return 'N/A';
    }

    if (project.sponsor_call_status === 'Up to Date') {
        return '✓';
    }

    const days = Math.abs(project.days_overdue);
    if (project.days_overdue > 0) {
        return `${days}d overdue`;
    } else if (project.days_overdue < 0) {
        return `${days}d until due`;
    } else {
        return 'Due today';
    }
}

function formatDate(dateString) {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatNumber(num) {
    if (num === null || num === undefined) return '0';
    return parseFloat(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Load projects on page load
document.addEventListener('DOMContentLoaded', loadProjects);
