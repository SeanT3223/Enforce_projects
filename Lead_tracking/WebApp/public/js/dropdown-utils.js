// Shared utility functions for dropdown text truncation
// This file provides consistent dropdown text handling across all pages

/**
 * Truncate text to a specified length and add ellipsis
 * @param {string} text - The text to truncate
 * @param {number} maxLength - Maximum length before truncation (default: 60)
 * @returns {string} - Truncated text with ellipsis if needed
 */
function truncateText(text, maxLength = 60) {
    if (!text) return text;
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength).trim() + '...';
}

/**
 * Apply text truncation to all options in a select element
 * @param {HTMLSelectElement|string} selectElement - The select element or its ID
 * @param {number} maxLength - Maximum length for option text
 * @param {boolean} preserveOriginal - Whether to store original text in title attribute
 */
function truncateSelectOptions(selectElement, maxLength = 50, preserveOriginal = true) {
    try {
        // Handle both element and ID string
        const select = typeof selectElement === 'string' 
            ? document.getElementById(selectElement) 
            : selectElement;
        
        if (!select || !select.options) return;
        
        // Process all options safely
        const options = Array.from(select.options || []);
        options.forEach(option => {
            if (option && option.value && option.textContent && option.textContent.length > maxLength) {
                const originalText = option.textContent;
                option.textContent = truncateText(originalText, maxLength);
                
                if (preserveOriginal) {
                    option.title = originalText; // Show full text on hover
                }
            }
        });
    } catch (error) {
        console.warn('Error in truncateSelectOptions:', error);
    }
}

/**
 * Apply truncation to all dropdowns on the current page
 * Uses smart defaults based on dropdown type
 */
function truncateAllDropdowns() {
    try {
        // Common dropdown IDs and their optimal lengths
        const dropdownConfigs = {
            // Filter dropdowns
            'filterDayforceRep': 35,
            'filterService': 40,
            'filterPackage': 45,
            'filterStatus': 30,
            'filterCustomer': 40,
            'filterTalentModule': 35,
            'filterSource': 30,
            
            // Form dropdowns
            'dayforceRep': 35,
            'serviceInterest': 40,
            'packageInterest': 45,
            'status': 30,
            'customer': 40,
            'talentModule': 35,
            'source': 30,
            
            // Other common dropdowns
            'pageSelector': 25
        };
        
        // Apply specific configurations
        Object.entries(dropdownConfigs).forEach(([id, maxLength]) => {
            try {
                truncateSelectOptions(id, maxLength);
            } catch (error) {
                console.warn('Could not truncate dropdown:', id, error);
            }
        });
        
        // Apply default truncation to any other select elements
        document.querySelectorAll('select').forEach(select => {
            try {
                if (!dropdownConfigs[select.id]) {
                    truncateSelectOptions(select, 50); // Default length
                }
            } catch (error) {
                console.warn('Could not truncate dropdown:', select.id, error);
            }
        });
    } catch (error) {
        console.warn('Error in truncateAllDropdowns:', error);
    }
}

/**
 * Initialize dropdown truncation when DOM is loaded
 * Call this function when the page loads or after dynamically populating dropdowns
 */
function initDropdownTruncation() {
    // Wait for other scripts to load and populate dropdowns first
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            // Add a small delay to let other scripts populate dropdowns first
            setTimeout(truncateAllDropdowns, 100);
        });
    } else {
        // Add a small delay to let other scripts populate dropdowns first
        setTimeout(truncateAllDropdowns, 100);
    }
}

// Auto-initialize when script loads (with delay for other scripts)
initDropdownTruncation();

// Log successful loading for debugging
console.log('✅ Dropdown truncation utilities loaded successfully');

// Export functions for manual use
window.truncateText = truncateText;
window.truncateSelectOptions = truncateSelectOptions;
window.truncateAllDropdowns = truncateAllDropdowns;
window.initDropdownTruncation = initDropdownTruncation;