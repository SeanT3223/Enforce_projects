// Store data globally for export
let globalProjectsByBG = {};
let globalSummaryData = [];

// Fetch and display projects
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

        // Store data globally for export
        globalProjectsByBG = projectsByBG;
        globalSummaryData = summaryData;

        // Calculate and display total project count
        const totalProjects = summaryData.reduce((sum, bg) => sum + bg.project_count, 0);
        displayTotalCount(totalProjects);

        // Display summary
        displaySummary(summaryData, summaryContainer);

        // Display projects
        displayProjects(projectsByBG, projectsContainer);

        // Show export button
        document.getElementById('export-btn').style.display = 'inline-block';

    } catch (error) {
        console.error('Error loading data:', error);
        loadingEl.style.display = 'none';
        errorEl.textContent = 'Error loading projects: ' + error.message;
        errorEl.style.display = 'block';
    }
}

function displayTotalCount(total) {
    const counterEl = document.getElementById('total-counter');
    const countEl = document.getElementById('total-count');
    countEl.textContent = total;
    counterEl.style.display = 'flex';
}

function displaySummary(summaryData, container) {
    container.innerHTML = '';
    container.style.display = 'grid';

    summaryData.forEach(bg => {
        const card = document.createElement('div');
        card.className = 'summary-card';

        const utilizationPercent = bg.total_hours_budget > 0
            ? ((bg.total_hours_billed / bg.total_hours_budget) * 100).toFixed(1)
            : 'N/A';

        card.innerHTML = `
            <h3>${bg.Business_Group}</h3>
            <div class="stat">Projects: <span class="stat-value">${bg.project_count}</span></div>
            <div class="stat">Hours Billed: <span class="stat-value">${formatNumber(bg.total_hours_billed)}</span></div>
            <div class="stat">Hours Budget: <span class="stat-value">${formatNumber(bg.total_hours_budget)}</span></div>
            <div class="stat">Avg Completion: <span class="stat-value">${bg.avg_completion}%</span></div>
            <div class="stat">Tasks: <span class="stat-value">${bg.completed_tasks} / ${bg.total_tasks}</span></div>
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
        header.innerHTML = `
            <span>${bgName}</span>
            <span class="bg-count">${projects.length} Project${projects.length !== 1 ? 's' : ''}</span>
        `;

        const table = document.createElement('table');
        table.className = 'projects-table';
        table.innerHTML = `
            <thead>
                <tr>
                    <th>Project Name</th>
                    <th>Hours Billed</th>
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
    return `
        <tr>
            <td class="project-name">${escapeHtml(project.Project_name)}</td>
            <td class="hours-cell">${formatNumber(project.Hours_billed)}</td>
        </tr>
    `;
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

// Export to Excel function
function exportToExcel() {
    if (!XLSX) {
        alert('Export library not loaded. Please refresh the page.');
        return;
    }

    const wb = XLSX.utils.book_new();

    // Sheet 1: Summary by Business Group
    const summaryRows = globalSummaryData.map(bg => ({
        'Business Group': bg.Business_Group,
        'Project Count': bg.project_count,
        'Hours Billed': parseFloat(bg.total_hours_billed) || 0,
        'Hours Budget': parseFloat(bg.total_hours_budget) || 0,
        'Avg Completion %': parseFloat(bg.avg_completion) || 0,
        'Completed Tasks': bg.completed_tasks,
        'Total Tasks': bg.total_tasks
    }));
    const summarySheet = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

    // Sheet 2: All Projects Detail
    const projectRows = [];
    const sortedBGs = Object.keys(globalProjectsByBG).sort();
    sortedBGs.forEach(bgName => {
        const projects = globalProjectsByBG[bgName];
        projects.forEach(project => {
            projectRows.push({
                'Business Group': bgName,
                'Project Name': project.Project_name,
                'Hours Billed': parseFloat(project.Hours_billed) || 0
            });
        });
    });
    const projectsSheet = XLSX.utils.json_to_sheet(projectRows);
    XLSX.utils.book_append_sheet(wb, projectsSheet, 'All Projects');

    // Generate filename with date
    const date = new Date().toISOString().split('T')[0];
    const filename = `Project_Organization_${date}.xlsx`;

    // Download
    XLSX.writeFile(wb, filename);
}

// Load projects on page load
document.addEventListener('DOMContentLoaded', () => {
    loadProjects();

    // Add export button click handler
    document.getElementById('export-btn').addEventListener('click', exportToExcel);
});
