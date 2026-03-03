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
// Page info is now integrated into the page selector dropdown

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

// Note: truncateText function is now provided by dropdown-utils.js

// Load Dayforce Rep dropdown options
async function loadDayforceRepOptions() {
    try {
        console.log('📋 Loading Dayforce Rep dropdown options...');
        
        const response = await fetch(API_URL + '/regions/names');
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const regionNames = await response.json();
        console.log('✅ Loaded region names:', regionNames.length, 'options');
        
        const dayforceRepSelect = document.getElementById('dayforceRep');
        if (dayforceRepSelect) {
            // Clear all existing options (multi-select doesn't need placeholder)
            dayforceRepSelect.innerHTML = '';
            
            // Add region names as options
            regionNames.forEach(name => {
                const option = document.createElement('option');
                option.value = name;
                option.textContent = name; // Let utility script handle truncation
                dayforceRepSelect.appendChild(option);
            });
            
            console.log('✅ Dayforce Rep dropdown populated with', regionNames.length, 'options');
        } else {
            console.log('ℹ️ Dayforce Rep dropdown not found on this page');
        }
        
    } catch (error) {
        console.error('❌ Error loading Dayforce Rep options:', error);
    }
}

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
        option.textContent = rep; // Let utility script handle truncation
        filterDayforceRep.appendChild(option);
    });
    
    // Add service options
    uniqueServices.forEach(service => {
        const option = document.createElement('option');
        option.value = service;
        option.textContent = service; // Let utility script handle truncation
        filterService.appendChild(option);
    });
    
    // Add package options
    uniquePackages.forEach(package => {
        const option = document.createElement('option');
        option.value = package;
        option.textContent = package; // Let utility script handle truncation
        filterPackage.appendChild(option);
    });
    
    // Apply truncation to filter dropdowns after they're populated
    if (window.truncateAllDropdowns) {
        setTimeout(() => window.truncateAllDropdowns(), 50);
    }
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
        
        // Status filter (now using new Status field)
        const matchesStatus = statusFilter === '' || prospect.Status === statusFilter;
        
        return matchesSearch && matchesDayforceRep && matchesService && matchesPackage && matchesStatus;
    });
    
    console.log('Filtered results:', filteredProspects.length, 'out of', allProspects.length);
    
    // Reset to first page when applying filters
    currentPage = 1;
    
    // Render the filtered table
    renderTable();
}

// Updated renderTable function with better debugging
function renderTable() {
    console.log('=== RENDER TABLE DEBUG ===');
    console.log('Current page:', currentPage);
    console.log('Total prospects:', filteredProspects.length);
    console.log('Rows per page:', rowsPerPage);
    
    // Clear existing table rows
    prospectsTableBody.innerHTML = '';
    
    // Calculate pagination
    const startIndex = (currentPage - 1) * rowsPerPage;
    const endIndex = startIndex + rowsPerPage;
    const paginatedProspects = filteredProspects.slice(startIndex, endIndex);
    
    console.log('Start index:', startIndex);
    console.log('End index:', endIndex);
    console.log('Paginated prospects:', paginatedProspects.length);
    console.log('First prospect ID:', paginatedProspects[0]?.Entry_id);
    console.log('Last prospect ID:', paginatedProspects[paginatedProspects.length - 1]?.Entry_id);
    
    if (paginatedProspects.length === 0) {
        // No results found
        const noResultsRow = document.createElement('tr');
        noResultsRow.innerHTML = `<td colspan="8" style="text-align: center;">No prospects found</td>`;
        prospectsTableBody.appendChild(noResultsRow);
    } else {
        // Create a row for each prospect
        paginatedProspects.forEach((prospect, index) => {
            const row = document.createElement('tr');
            
            // Format date
            const leadReceivedDate = prospect.Lead_received ? 
                new Date(prospect.Lead_received).toLocaleDateString() : 'N/A';
            
            // Determine status class based on new Status field
            let statusClass = 'status-pending'; // Default to pending instead of not-converted
            if (prospect.Status === 'Accepted') {
                statusClass = 'status-converted'; // Accepted is the new "converted" status
            } else if (prospect.Status === 'Pending') {
                statusClass = 'status-pending';
            } else if (prospect.Status === 'Rejected') {
                statusClass = 'status-rejected';
            } else if (prospect.Status === 'Customer Meeting Completed') {
                statusClass = 'status-pending';
            } else if (prospect.Status === 'Proposal Provided') {
                statusClass = 'status-pending';
            }
            
            // Use the new Status field
            const statusText = prospect.Status || 'Pending';
            
            // Format region information
            const regionInfo = prospect.region_category && prospect.region_name ? 
                `${prospect.region_category}` : 'N/A';
            
            row.innerHTML = `
                <td>${prospect.Dayforce_rep || 'N/A'}</td>
                <td><span class="region-badge" title="Region: ${regionInfo}">${regionInfo}</span></td>
                <td>${prospect.Prospect_name || 'N/A'} <small>(ID: ${prospect.Entry_id})</small></td>
                <td>${prospect.Service_interest || 'N/A'}</td>
                <td>${prospect.Package_interest || 'N/A'}</td>
                <td>${prospect.Submitter || 'N/A'}</td>
                <td>${leadReceivedDate}</td>
                <td><span class="status-pill ${statusClass}">${statusText}</span></td>
                <td>
                    <button class="action-btn edit-btn" onclick="editProspect(${prospect.Entry_id})" title="Edit Prospect">
                        <i class="fas fa-edit"></i>
                    </button>
                    <button class="action-btn delete-btn" onclick="deleteProspect(${prospect.Entry_id})" title="Delete Prospect">
                        <i class="fas fa-trash"></i>
                    </button>
                </td>
            `;
            
            prospectsTableBody.appendChild(row);
            
            // Log the first few entries to verify different data
            if (index < 3) {
                console.log(`Row ${startIndex + index + 1}:`, prospect.Prospect_name, '(ID:', prospect.Entry_id + ')', 'Region:', regionInfo);
            }
        });
    }
    
    // Always update pagination after rendering
    updatePagination();
}

// Updated updatePagination function with page selector
function updatePagination() {
    const totalPages = Math.ceil(filteredProspects.length / rowsPerPage) || 1;
    
    console.log('=== PAGINATION UPDATE DEBUG ===');
    console.log('Current page:', currentPage);
    console.log('Total pages:', totalPages);
    
    // Update page selector dropdown to show "Page X of Y" format
    const pageSelector = document.getElementById('pageSelector');
    if (pageSelector) {
        pageSelector.innerHTML = '';
        for (let i = 1; i <= totalPages; i++) {
            const option = document.createElement('option');
            option.value = i;
            option.textContent = `Page ${i} of ${totalPages}`;
            if (i === currentPage) {
                option.selected = true;
            }
            pageSelector.appendChild(option);
        }
    }
    
    // Disable/enable pagination buttons
    const prevDisabled = currentPage <= 1;
    const nextDisabled = currentPage >= totalPages || totalPages <= 1;
    
    console.log('Previous button disabled:', prevDisabled);
    console.log('Next button disabled:', nextDisabled);
    
    prevPageBtn.disabled = prevDisabled;
    nextPageBtn.disabled = nextDisabled;
    
    // Visual debugging - add classes to show button states
    if (prevDisabled) {
        prevPageBtn.classList.add('disabled');
    } else {
        prevPageBtn.classList.remove('disabled');
    }
    
    if (nextDisabled) {
        nextPageBtn.classList.add('disabled');
    } else {
        nextPageBtn.classList.remove('disabled');
    }
}

// Go to specific page
function goToPage(pageNumber) {
    const totalPages = Math.ceil(filteredProspects.length / rowsPerPage) || 1;
    
    console.log('=== GO TO PAGE DEBUG ===');
    console.log('Requested page:', pageNumber);
    console.log('Total pages:', totalPages);
    
    if (pageNumber >= 1 && pageNumber <= totalPages) {
        currentPage = pageNumber;
        console.log('✅ Navigated to page:', currentPage);
        renderTable();
        
        // Scroll to top of page with smooth animation
        window.scrollTo({
            top: 0,
            behavior: 'smooth'
        });
    } else {
        console.log('❌ Invalid page number:', pageNumber);
    }
}

// Updated changePage function with better debugging and scroll to top
function changePage(direction) {
    const totalPages = Math.ceil(filteredProspects.length / rowsPerPage) || 1;
    
    console.log('=== PAGINATION DEBUG ===');
    console.log('Direction:', direction);
    console.log('Current page:', currentPage);
    console.log('Total pages:', totalPages);
    console.log('Filtered prospects:', filteredProspects.length);
    console.log('Rows per page:', rowsPerPage);
    
    const oldPage = currentPage;
    
    if (direction === 'prev' && currentPage > 1) {
        currentPage--;
        console.log('✅ Moving to previous page:', currentPage);
    } else if (direction === 'next' && currentPage < totalPages) {
        currentPage++;
        console.log('✅ Moving to next page:', currentPage);
    } else {
        console.log('❌ Page change blocked');
        console.log('Reason:', direction === 'prev' ? 'Already on first page' : 'Already on last page or no more pages');
        return; // Exit early if no change needed
    }
    
    // Verify the page actually changed
    if (oldPage !== currentPage) {
        console.log('Page changed from', oldPage, 'to', currentPage);
        renderTable();
        
        // Scroll to top of page with smooth animation
        window.scrollTo({
            top: 0,
            behavior: 'smooth'
        });
        console.log('🔝 Scrolled to top of page');
    } else {
        console.log('⚠️ Page did not change');
    }
}

// Convert button functionality removed - status is now managed through edit form dropdown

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

// Add this function to manually test pagination
function testPagination() {
    console.log('=== MANUAL PAGINATION TEST ===');
    console.log('Current state:');
    console.log('- allProspects:', allProspects.length);
    console.log('- filteredProspects:', filteredProspects.length);
    console.log('- currentPage:', currentPage);
    console.log('- rowsPerPage:', rowsPerPage);
    console.log('- totalPages:', Math.ceil(filteredProspects.length / rowsPerPage));
    
    if (filteredProspects.length > rowsPerPage) {
        console.log('✅ Should have multiple pages');
        changePage('next');
    } else {
        console.log('❌ Not enough data for multiple pages');
    }
}

// Enhanced event listener setup with better error handling
document.addEventListener('DOMContentLoaded', () => {
    console.log('=== DOM LOADED ===');
    
    // Verify elements exist
    if (!prevPageBtn || !nextPageBtn) {
        console.error('❌ Pagination buttons not found!');
        return;
    }
    
    console.log('✅ Pagination buttons found');
    
    // Load dropdown options first, then fetch data
    loadDayforceRepOptions();
    fetchProspects();
    
    // Search button click
    searchBtn?.addEventListener('click', filterProspects);
    
    // Search input enter key
    searchInput?.addEventListener('keyup', (e) => {
        if (e.key === 'Enter') {
            filterProspects();
        }
    });
    
    // Filter change events
    filterDayforceRep?.addEventListener('change', filterProspects);
    filterService?.addEventListener('change', filterProspects);
    filterPackage?.addEventListener('change', filterProspects);
    filterStatus?.addEventListener('change', filterProspects);
    
    // Pagination clicks with enhanced debugging
    prevPageBtn.addEventListener('click', (e) => {
        console.log('⬅️ Previous button clicked');
        e.preventDefault();
        changePage('prev');
    });
    
    nextPageBtn.addEventListener('click', (e) => {
        console.log('➡️ Next button clicked');
        e.preventDefault();
        changePage('next');
    });
    
    // Page selector dropdown
    const pageSelector = document.getElementById('pageSelector');
    if (pageSelector) {
        pageSelector.addEventListener('change', (e) => {
            const selectedPage = parseInt(e.target.value);
            if (selectedPage && selectedPage > 0) {
                console.log('📄 Page selector changed to:', selectedPage);
                goToPage(selectedPage);
            }
        });
    }
    
    console.log('✅ All event listeners attached');
    
    // Check if FontAwesome is loaded and show fallbacks if not
    setTimeout(() => {
        checkFontAwesome();
    }, 1000);
    
    // Add prospect form event listener
    const prospectForm = document.getElementById('addProspectForm');
    if (prospectForm) {
        prospectForm.addEventListener('submit', handleProspectFormSubmit);
        console.log('✅ Prospect form event listener attached');
    }
});

// === PROSPECT FORM FUNCTIONS ===

// Toggle prospect form visibility
function toggleProspectForm() {
    const container = document.getElementById('prospectFormContainer');
    const toggle = document.getElementById('prospectFormToggle');
    const header = document.querySelector('.form-header');
    
    if (container.style.display === 'none' || container.style.display === '') {
        container.style.display = 'block';
        toggle.classList.add('fa-chevron-up');
        toggle.classList.remove('fa-chevron-down');
        header.classList.add('expanded');
    } else {
        container.style.display = 'none';
        toggle.classList.add('fa-chevron-down');
        toggle.classList.remove('fa-chevron-up');
        header.classList.remove('expanded');
    }
}

// Handle prospect form submission
async function handleProspectFormSubmit(event) {
    event.preventDefault();
    
    const formData = new FormData(event.target);
    
    // Handle multi-select Dayforce reps
    const dayforceRepSelect = document.getElementById('dayforceRep');
    const selectedReps = Array.from(dayforceRepSelect.selectedOptions).map(option => option.value);
    const dayforceRepString = selectedReps.join(' and ');
    
    const data = {
        Dayforce_rep: dayforceRepString,
        Prospect_name: formData.get('prospectName'),
        Service_interest: formData.get('serviceInterest'),
        Package_interest: formData.get('packageInterest'),
        Submitter: formData.get('submitter'),
        Lead_received: formData.get('leadReceived'),
        Status: formData.get('status')
    };
    
    // Validate required fields
    const requiredFields = ['Dayforce_rep', 'Prospect_name', 'Service_interest', 'Package_interest', 'Submitter'];
    const missingFields = requiredFields.filter(field => !data[field] || data[field].trim() === '');
    
    if (missingFields.length > 0) {
        showProspectError('Please fill in all required fields: ' + missingFields.join(', '));
        return;
    }
    
    try {
        const isEditing = editingProspectId !== null;
        const url = isEditing ? `${API_URL}/${editingProspectId}` : API_URL;
        const method = isEditing ? 'PUT' : 'POST';
        
        console.log(`📤 ${isEditing ? 'Updating' : 'Creating'} prospect:`, data);
        
        const response = await fetch(url, {
            method: method,
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(data)
        });
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const result = await response.json();
        console.log(`✅ Prospect ${isEditing ? 'updated' : 'created'}:`, result);
        
        showProspectSuccess(`Prospect ${isEditing ? 'updated' : 'added'} successfully!`);
        
        // Reset form and collapse it
        event.target.reset();
        resetEditingMode();
        toggleProspectForm();
        
        // Reset to first page and reload prospects data to show the changes
        currentPage = 1;
        fetchProspects();
        
    } catch (error) {
        console.error(`❌ Error ${editingProspectId ? 'updating' : 'creating'} prospect:`, error);
        showProspectError(`Failed to ${editingProspectId ? 'update' : 'create'} prospect: ` + error.message);
    }
}

// Reset prospect form
function resetProspectForm() {
    document.getElementById('addProspectForm').reset();
    resetEditingMode();
    hideProspectMessages();
}

// Show prospect success message
function showProspectSuccess(message) {
    const successEl = document.getElementById('prospectSuccessMessage');
    const errorEl = document.getElementById('prospectErrorMessage');
    
    errorEl.style.display = 'none';
    successEl.textContent = message;
    successEl.style.display = 'block';
    
    setTimeout(() => {
        successEl.style.display = 'none';
    }, 5000);
}

// Show prospect error message
function showProspectError(message) {
    const successEl = document.getElementById('prospectSuccessMessage');
    const errorEl = document.getElementById('prospectErrorMessage');
    
    successEl.style.display = 'none';
    errorEl.textContent = message;
    errorEl.style.display = 'block';
    
    setTimeout(() => {
        errorEl.style.display = 'none';
    }, 8000);
}

// Hide prospect messages
function hideProspectMessages() {
    document.getElementById('prospectSuccessMessage').style.display = 'none';
    document.getElementById('prospectErrorMessage').style.display = 'none';
}

// === PROSPECT EDIT/DELETE FUNCTIONS ===

let editingProspectId = null;

// Edit prospect function
function editProspect(id) {
    const prospect = allProspects.find(p => p.Entry_id === parseInt(id));
    if (!prospect) {
        showProspectError('Prospect not found');
        return;
    }
    
    // Fill form with existing data
    const dayforceRepSelect = document.getElementById('dayforceRep');
    if (dayforceRepSelect && prospect.Dayforce_rep) {
        // Split the reps by " and " and select matching options
        const existingReps = prospect.Dayforce_rep.split(' and ').map(rep => rep.trim());
        
        // Clear current selections
        Array.from(dayforceRepSelect.options).forEach(option => {
            option.selected = existingReps.includes(option.value);
        });
    }
    
    document.getElementById('prospectName').value = prospect.Prospect_name || '';
    document.getElementById('serviceInterest').value = prospect.Service_interest || '';
    document.getElementById('packageInterest').value = prospect.Package_interest || '';
    document.getElementById('submitter').value = prospect.Submitter || '';
    document.getElementById('leadReceived').value = prospect.Lead_received || '';
    document.getElementById('status').value = prospect.Status || 'Pending';
    
    // Set editing mode
    editingProspectId = parseInt(id);
    
    // Update form UI
    const formHeader = document.querySelector('.form-header h2');
    const submitBtn = document.querySelector('.submit-btn');
    const cancelBtn = document.querySelector('.cancel-btn');
    formHeader.innerHTML = '<i class="fas fa-edit"></i> Edit Prospect';
    submitBtn.innerHTML = '<i class="fas fa-save"></i> Update Prospect';
    
    // Show cancel button when editing
    if (cancelBtn) {
        cancelBtn.style.display = 'inline-flex';
    }
    
    // Show the form if it's hidden
    const container = document.getElementById('prospectFormContainer');
    if (container.style.display === 'none') {
        toggleProspectForm();
    }
    
    // Scroll to form
    document.querySelector('.add-prospect-section').scrollIntoView({ behavior: 'smooth' });
}

// Delete prospect function
async function deleteProspect(id) {
    const prospect = allProspects.find(p => p.Entry_id === parseInt(id));
    if (!prospect) {
        showProspectError('Prospect not found');
        return;
    }
    
    const confirmMessage = `Are you sure you want to delete this prospect?\n\nProspect: ${prospect.Prospect_name}\nDayforce Rep: ${prospect.Dayforce_rep}\n\nThis action cannot be undone.`;
    
    if (!confirm(confirmMessage)) {
        return;
    }
    
    try {
        console.log(`🗑️ Deleting prospect ${id}`);
        
        const response = await fetch(`${API_URL}/${id}`, {
            method: 'DELETE'
        });
        
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        
        const result = await response.json();
        console.log('✅ Prospect deleted:', result);
        
        showProspectSuccess('Prospect deleted successfully!');
        
        // Reset to first page and reload prospects data to show the updated list
        currentPage = 1;
        fetchProspects();
        
    } catch (error) {
        console.error('❌ Error deleting prospect:', error);
        showProspectError('Failed to delete prospect: ' + error.message);
    }
}

// Reset editing mode
function resetEditingMode() {
    editingProspectId = null;
    const formHeader = document.querySelector('.form-header h2');
    const submitBtn = document.querySelector('.submit-btn');
    const cancelBtn = document.querySelector('.cancel-btn');
    formHeader.innerHTML = '<i class="fas fa-plus-circle"></i> Add New Prospect';
    submitBtn.innerHTML = '<i class="fas fa-plus"></i> Add Prospect';
    
    // Hide cancel button when not editing
    if (cancelBtn) {
        cancelBtn.style.display = 'none';
    }
}

// Check if FontAwesome is loaded
function checkFontAwesome() {
    // Create a test element with FontAwesome icon
    const testElement = document.createElement('i');
    testElement.className = 'fas fa-edit';
    testElement.style.position = 'absolute';
    testElement.style.left = '-9999px';
    document.body.appendChild(testElement);
    
    // Check if FontAwesome styles are applied
    const computedStyle = window.getComputedStyle(testElement);
    const fontFamily = computedStyle.fontFamily;
    
    document.body.removeChild(testElement);
    
    // If FontAwesome isn't loaded, show fallback text
    if (!fontFamily.includes('Font Awesome')) {
        console.log('❌ FontAwesome not loaded, showing fallback icons');
        const allFallbacks = document.querySelectorAll('.btn-fallback');
        allFallbacks.forEach(fallback => {
            fallback.style.opacity = '1';
        });
        
        const allIcons = document.querySelectorAll('.action-btn i[class*="fa"]');
        allIcons.forEach(icon => {
            icon.style.opacity = '0';
        });
    } else {
        console.log('✅ FontAwesome loaded successfully');
        // Make sure icons are visible
        const allIcons = document.querySelectorAll('.action-btn i[class*="fa"]');
        allIcons.forEach(icon => {
            icon.style.opacity = '1';
        });
    }
}