// DOM Elements
const searchInput = document.getElementById('searchInput');
const searchBtn = document.getElementById('searchBtn');
const filterDayforceRep = document.getElementById('filterDayforceRep');
const filterService = document.getElementById('filterService');
const filterPackage = document.getElementById('filterPackage');
const filterStatus = document.getElementById('filterStatus');
const prospectsTableBody = document.getElementById('prospectsTableBody');
const loadingIndicator = document.getElementById('loadingIndicator');
const errorMessage = document.getElementById('errorMessage');
const prevPageBtn = document.getElementById('prevPage');
const nextPageBtn = document.getElementById('nextPage');
const pageInfoSpan = document.getElementById('pageInfo');

// State variables
let allProspects = [];
let filteredProspects = [];
let uniqueServices = new Set();
let uniquePackages = new Set();
let uniqueDayforceReps = new Set();
let currentPage = 1;
const rowsPerPage = 10;

// API URL - UPDATED FOR NETWORK ACCESS
const API_URL = window.location.origin + '/api/prospects';

// Fetch prospects data from API
async function fetchProspects() {
    try {
        showLoading(true);
        console.log('Fetching prospects from:', API_URL);
        
        const response = await fetch(API_URL);
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const data = await response.json();
        console.log('Fetched prospects data:', data.length, 'records');
        if (data.length > 0) {
            console.log('Sample record structure:', Object.keys(data[0]));
            console.log('Sample record:', data[0]);
        }
        
        allProspects = data;
        filteredProspects = [...allProspects];
        
        // Extract unique values
        extractUniqueValues();
        
        // Populate filter dropdowns
        populateFilterDropdowns();
        
        // Render the table
        renderTable();
        
        showLoading(false);
    } catch (error) {
        showError('Failed to fetch prospects data: ' + error.message);
        console.error('Error fetching prospects:', error);
        showLoading(false);
    }
}

// Extract unique values for filter dropdowns
function extractUniqueValues() {
    uniqueServices.clear();
    uniquePackages.clear();
    uniqueDayforceReps.clear();
    
    allProspects.forEach(prospect => {
        if (prospect.Service_interest) {
            uniqueServices.add(prospect.Service_interest);
        }
        if (prospect.Package_interest) {
            uniquePackages.add(prospect.Package_interest);
        }
        if (prospect.Dayforce_rep) {
            uniqueDayforceReps.add(prospect.Dayforce_rep);
        }
    });
}

// Populate filter dropdowns with unique values
function populateFilterDropdowns() {
    // Clear existing options (keeping the first 'All' option)
    filterDayforceRep.innerHTML = '<option value="">All Dayforce Reps</option>';
    filterService.innerHTML = '<option value="">All Services</option>';
    filterPackage.innerHTML = '<option value="">All Packages</option>';
    
    // Add Dayforce Rep options
    uniqueDayforceReps.forEach(rep => {
        const option = document.createElement('option');
        option.value = rep;
        option.textContent = rep;
        filterDayforceRep.appendChild(option);
    });
    
    // Add service options
    uniqueServices.forEach(service => {
        const option = document.createElement('option');
        option.value = service;
        option.textContent = service;
        filterService.appendChild(option);
    });
    
    // Add package options
    uniquePackages.forEach(package => {
        const option = document.createElement('option');
        option.value = package;
        option.textContent = package;
        filterPackage.appendChild(option);
    });
}

// Apply filters and search
function filterProspects() {
    const searchTerm = searchInput.value.toLowerCase();
    const dayforceRepFilter = filterDayforceRep.value;
    const serviceFilter = filterService.value;
    const packageFilter = filterPackage.value;
    const statusFilter = filterStatus.value;
    
    console.log('Applying filters:', {
        searchTerm,
        dayforceRepFilter,
        serviceFilter,
        packageFilter,
        statusFilter
    });
    
    filteredProspects = allProspects.filter(prospect => {
        // Search term filter (check in multiple fields)
        const matchesSearch = searchTerm === '' || 
            (prospect.Dayforce_rep && prospect.Dayforce_rep.toLowerCase().includes(searchTerm)) ||
            (prospect.Prospect_name && prospect.Prospect_name.toLowerCase().includes(searchTerm)) ||
            (prospect.Submitter && prospect.Submitter.toLowerCase().includes(searchTerm));
        
        // Dayforce Rep filter
        const matchesDayforceRep = dayforceRepFilter === '' || prospect.Dayforce_rep === dayforceRepFilter;
        
        // Service filter
        const matchesService = serviceFilter === '' || prospect.Service_interest === serviceFilter;
        
        // Package filter
        const matchesPackage = packageFilter === '' || prospect.Package_interest === packageFilter;
        
        // Status filter
        const matchesStatus = statusFilter === '' || 
            (statusFilter === '1' && prospect.Converted_to_client === 1) ||
            (statusFilter === '0' && (prospect.Converted_to_client === 0 || prospect.Converted_to_client === null));
        
        return matchesSearch && matchesDayforceRep && matchesService && matchesPackage && matchesStatus;
    });
    
    console.log('Filtered results:', filteredProspects.length, 'out of', allProspects.length);
    
    // Reset to first page when applying filters
    currentPage = 1;
    
    // Render the filtered table
    renderTable();
}

// Render the table with current page data
function renderTable() {
    console.log('Rendering table - Current page:', currentPage, 'Total prospects:', filteredProspects.length);
    
    // Clear existing table rows
    prospectsTableBody.innerHTML = '';
    
    // Calculate pagination
    const startIndex = (currentPage - 1) * rowsPerPage;
    const endIndex = startIndex + rowsPerPage;
    const paginatedProspects = filteredProspects.slice(startIndex, endIndex);
    
    console.log('Paginated prospects:', paginatedProspects.length, 'from index', startIndex, 'to', endIndex);
    
    if (paginatedProspects.length === 0) {
        // No results found
        const noResultsRow = document.createElement('tr');
        noResultsRow.innerHTML = `<td colspan="8" style="text-align: center;">No prospects found</td>`;
        prospectsTableBody.appendChild(noResultsRow);
    } else {
        // Create a row for each prospect
        paginatedProspects.forEach(prospect => {
            const row = document.createElement('tr');
            
            // Format date
            const submissionDate = prospect.Submission_timestamp ? 
                new Date(prospect.Submission_timestamp).toLocaleDateString() : 'N/A';
            
            // Determine status class
            const statusClass = prospect.Converted_to_client === 1 ? 
                'status-converted' : 'status-not-converted';
            
            // Determine status text
            const statusText = prospect.Converted_to_client === 1 ? 
                'Converted' : 'Not Converted';
            
            // Check if already converted to disable convert button
            const isConverted = prospect.Converted_to_client === 1;
            
            row.innerHTML = `
                <td>${prospect.Dayforce_rep || 'N/A'}</td>
                <td>${prospect.Prospect_name || 'N/A'}</td>
                <td>${prospect.Service_interest || 'N/A'}</td>
                <td>${prospect.Package_interest || 'N/A'}</td>
                <td>${prospect.Submitter || 'N/A'}</td>
                <td>${submissionDate}</td>
                <td><span class="status-pill ${statusClass}">${statusText}</span></td>
                <td>
                    <button class="convert-btn" data-id="${prospect.Entry_id}" title="Convert to Client" ${isConverted ? 'disabled' : ''}>
                        ${isConverted ? 'Converted' : 'Convert'}
                    </button>
                    <button class="action-btn toggle-status" data-id="${prospect.Entry_id}" title="Toggle Status">
                        <i class="fas fa-exchange-alt"></i>
                    </button>
                </td>
            `;
            
            prospectsTableBody.appendChild(row);
        });
    }
    
    // Always update pagination after rendering
    updatePagination();
    
    // Attach event listeners to action buttons
    attachActionListeners();
}

// Update pagination controls
function updatePagination() {
    const totalPages = Math.ceil(filteredProspects.length / rowsPerPage) || 1;
    
    pageInfoSpan.textContent = `Page ${currentPage} of ${totalPages}`;
    
    // Disable/enable pagination buttons
    prevPageBtn.disabled = currentPage <= 1;
    nextPageBtn.disabled = currentPage >= totalPages || totalPages <= 1;
}

// Handle page navigation
function changePage(direction) {
    const totalPages = Math.ceil(filteredProspects.length / rowsPerPage) || 1;
    
    console.log(`ChangePage called: direction=${direction}, currentPage=${currentPage}, totalPages=${totalPages}, filteredProspects=${filteredProspects.length}`);
    
    if (direction === 'prev' && currentPage > 1) {
        currentPage--;
        console.log('Moving to previous page:', currentPage);
        renderTable();
    } else if (direction === 'next' && currentPage < totalPages) {
        currentPage++;
        console.log('Moving to next page:', currentPage);
        renderTable();
    } else {
        console.log('Page change blocked - currentPage:', currentPage, 'totalPages:', totalPages);
    }
}

// Attach event listeners to action buttons
function attachActionListeners() {
    const convertButtons = document.querySelectorAll('.convert-btn');
    const toggleButtons = document.querySelectorAll('.toggle-status');
    
    // Convert to client buttons
    convertButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            const id = e.currentTarget.dataset.id;
            await updateProspectStatus(id, 1, 'convert');
        });
    });
    
    // Toggle status buttons
    toggleButtons.forEach(button => {
        button.addEventListener('click', async (e) => {
            const id = e.currentTarget.dataset.id;
            
            // Find the prospect in our array
            const prospectIndex = allProspects.findIndex(p => p.Entry_id === parseInt(id));
            
            if (prospectIndex !== -1) {
                // Get the current status and toggle it
                const currentStatus = allProspects[prospectIndex].Converted_to_client === 1 ? 1 : 0;
                const newStatus = currentStatus === 1 ? 0 : 1;
                
                await updateProspectStatus(id, newStatus, 'toggle');
            }
        });
    });
}

// Update prospect status (unified function for both convert and toggle)
async function updateProspectStatus(id, newStatus, actionType) {
    console.log(`Attempting to update prospect ${id} to status ${newStatus} (${actionType})`);
    
    try {
        // Send update to API
        const response = await fetch(`${API_URL}/${id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ converted_to_client: newStatus })
        });
        
        console.log('API Response status:', response.status);
        
        if (!response.ok) {
            // Try to get the error message from the response
            let errorMessage = 'Failed to update status';
            try {
                const errorData = await response.json();
                errorMessage = errorData.message || errorMessage;
                console.error('API Error:', errorData);
            } catch (e) {
                console.error('Could not parse error response');
            }
            throw new Error(errorMessage);
        }
        
        const result = await response.json();
        console.log('API Success:', result);
        
        // Update local data
        const prospectIndex = allProspects.findIndex(p => p.Entry_id === parseInt(id));
        if (prospectIndex !== -1) {
            allProspects[prospectIndex].Converted_to_client = newStatus;
            console.log('Updated prospect in allProspects array');
        }
        
        // Update filtered data
        const filteredIndex = filteredProspects.findIndex(p => p.Entry_id === parseInt(id));
        if (filteredIndex !== -1) {
            filteredProspects[filteredIndex].Converted_to_client = newStatus;
            console.log('Updated prospect in filteredProspects array');
        }
        
        // Re-render table
        renderTable();
        
        // Show success message
        const actionText = actionType === 'convert' ? 'converted to client' : 'status updated';
        showSuccess(`Prospect ${actionText} successfully!`);
        
    } catch (error) {
        console.error('Error updating status:', error);
        showError(`Failed to update prospect: ${error.message}`);
    }
}

// Show/hide loading indicator
function showLoading(show) {
    loadingIndicator.style.display = show ? 'block' : 'none';
}

// Show error message
function showError(message) {
    errorMessage.textContent = message;
    errorMessage.style.display = 'block';
    
    // Hide error after 5 seconds
    setTimeout(() => {
        errorMessage.style.display = 'none';
    }, 5000);
}

// Show success message
function showSuccess(message) {
    // Create success message element if it doesn't exist
    let successMessage = document.getElementById('successMessage');
    if (!successMessage) {
        successMessage = document.createElement('div');
        successMessage.id = 'successMessage';
        successMessage.style.cssText = `
            color: #155724;
            background-color: #d4edda;
            padding: 1rem;
            border-radius: 4px;
            margin-top: 1rem;
            display: none;
        `;
        document.querySelector('.data-container').appendChild(successMessage);
    }
    
    successMessage.textContent = message;
    successMessage.style.display = 'block';
    
    // Hide success message after 3 seconds
    setTimeout(() => {
        successMessage.style.display = 'none';
    }, 3000);
}

// Event Listeners
document.addEventListener('DOMContentLoaded', () => {
    // Fetch data when page loads
    fetchProspects();
    
    // Search button click
    searchBtn.addEventListener('click', filterProspects);
    
    // Search input enter key
    searchInput.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') {
            filterProspects();
        }
    });
    
    // Filter change events
    filterDayforceRep.addEventListener('change', filterProspects);
    filterService.addEventListener('change', filterProspects);
    filterPackage.addEventListener('change', filterProspects);
    filterStatus.addEventListener('change', filterProspects);
    
    // Pagination clicks
    prevPageBtn.addEventListener('click', () => changePage('prev'));
    nextPageBtn.addEventListener('click', () => changePage('next'));
});