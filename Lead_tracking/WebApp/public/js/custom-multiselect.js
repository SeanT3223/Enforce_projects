/**
 * Custom Multi-Select Dropdown Component
 * Creates a better-looking dropdown alternative to native multi-select
 */

class CustomMultiSelect {
    static instances = [];
    
    constructor(container, options = {}) {
        this.container = typeof container === 'string' ? document.getElementById(container) : container;
        this.options = options;
        this.selectedValues = [];
        this.availableOptions = [];
        this.isOpen = false;
        this.closeOnSelect = options.closeOnSelect || false; // Option to close dropdown after each selection
        
        // Add this instance to global tracking
        CustomMultiSelect.instances.push(this);
        
        this.init();
    }
    
    init() {
        // Create the custom dropdown structure
        this.container.innerHTML = `
            <div class="custom-multiselect">
                <div class="multiselect-display">
                    <div class="multiselect-selected empty"></div>
                    <span class="multiselect-arrow">▼</span>
                </div>
                
                <!-- Hidden select for form submission -->
                <select name="${this.options.name || 'multiselect'}" multiple style="display: none;" ${this.options.required ? 'required' : ''}>
                </select>
            </div>
        `;
        
        // Create portal dropdown
        this.createPortalDropdown();
        
        this.multiselectContainer = this.container.querySelector('.custom-multiselect');
        this.display = this.container.querySelector('.multiselect-display');
        this.selectedContainer = this.container.querySelector('.multiselect-selected');
        this.arrow = this.container.querySelector('.multiselect-arrow');
        this.hiddenSelect = this.container.querySelector('select');
        
        this.setupEventListeners();
    }
    
    createPortalDropdown() {
        // Create dropdown as a separate element appended to body to avoid stacking context issues
        this.dropdown = document.createElement('div');
        this.dropdown.className = 'multiselect-dropdown multiselect-portal';
        this.dropdown.style.position = 'fixed';
        this.dropdown.style.zIndex = '2147483647';
        this.dropdown.style.display = 'none';
        this.dropdown.style.background = 'white';
        this.dropdown.style.border = '1px solid #ddd';
        this.dropdown.style.borderRadius = '8px';
        this.dropdown.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.15)';
        this.dropdown.style.maxHeight = '200px';
        this.dropdown.style.overflowY = 'auto';
        this.dropdown.style.top = '-9999px';
        this.dropdown.style.left = '-9999px';
        document.body.appendChild(this.dropdown);
        
        // Re-add event listener for the new dropdown
        this.dropdown.addEventListener('click', (e) => {
            e.stopPropagation();
        });
        
        console.log('Fresh portal dropdown created and appended to body');
    }
    
    setupEventListeners() {
        // Toggle dropdown
        this.display.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggle();
        });
        
        // Close dropdown when clicking outside
        document.addEventListener('click', (e) => {
            if (!this.container.contains(e.target) && !this.dropdown.contains(e.target)) {
                this.close();
            }
        });
        
        // Close dropdown when any other form element is focused
        document.addEventListener('focusin', (e) => {
            if (!this.container.contains(e.target) && !this.dropdown.contains(e.target)) {
                this.close();
            }
        });
        
        // Dropdown click handler is set up in createPortalDropdown()
        
        // Handle window resize and scroll to reposition dropdown
        window.addEventListener('resize', () => {
            if (this.isOpen) {
                this.repositionDropdown();
            }
        });
        
        window.addEventListener('scroll', () => {
            if (this.isOpen) {
                this.repositionDropdown();
            }
        });
    }
    
    setOptions(options) {
        this.availableOptions = options;
        this.renderOptions();
    }
    
    renderOptions() {
        this.dropdown.innerHTML = '';
        
        this.availableOptions.forEach(option => {
            const optionElement = document.createElement('div');
            optionElement.className = 'multiselect-option';
            optionElement.dataset.value = option.value;
            
            if (this.selectedValues.includes(option.value)) {
                optionElement.classList.add('selected');
            }
            
            optionElement.innerHTML = `
                <div class="multiselect-checkbox"></div>
                <span>${option.text}</span>
            `;
            
            optionElement.addEventListener('click', () => {
                this.toggleOption(option.value);
            });
            
            this.dropdown.appendChild(optionElement);
        });
    }
    
    toggleOption(value) {
        const index = this.selectedValues.indexOf(value);
        
        if (index > -1) {
            this.selectedValues.splice(index, 1);
        } else {
            this.selectedValues.push(value);
        }
        
        this.updateDisplay();
        this.updateHiddenSelect();
        this.renderOptions(); // Re-render to update selected state
        
        // Optionally close dropdown after selection
        if (this.closeOnSelect) {
            this.close();
        }
    }
    
    updateDisplay() {
        this.selectedContainer.innerHTML = '';
        
        if (this.selectedValues.length === 0) {
            this.selectedContainer.classList.add('empty');
        } else {
            this.selectedContainer.classList.remove('empty');
            
            this.selectedValues.forEach(value => {
                const option = this.availableOptions.find(opt => opt.value === value);
                if (option) {
                    const tag = document.createElement('div');
                    tag.className = 'multiselect-tag';
                    tag.innerHTML = `
                        <span class="multiselect-tag-text" title="${option.text}">${option.text}</span>
                        <button type="button" class="multiselect-tag-remove" data-value="${value}">×</button>
                    `;
                    
                    const removeBtn = tag.querySelector('.multiselect-tag-remove');
                    removeBtn.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this.toggleOption(value);
                    });
                    
                    this.selectedContainer.appendChild(tag);
                }
            });
        }
    }
    
    updateHiddenSelect() {
        this.hiddenSelect.innerHTML = '';
        this.selectedValues.forEach(value => {
            const option = document.createElement('option');
            option.value = value;
            option.selected = true;
            this.hiddenSelect.appendChild(option);
        });
    }
    
    toggle() {
        if (this.isOpen) {
            this.close();
        } else {
            this.open();
        }
    }
    
    repositionDropdown() {
        if (!this.isOpen) return;
        
        const displayRect = this.display.getBoundingClientRect();
        this.dropdown.style.top = `${displayRect.bottom}px`;
        this.dropdown.style.left = `${displayRect.left}px`;
        this.dropdown.style.width = `${displayRect.width}px`;
    }
    
    static closeAll() {
        CustomMultiSelect.instances.forEach(instance => {
            if (instance.isOpen) {
                instance.close();
            }
        });
    }
    
    open() {
        // Close all other multiselects first
        CustomMultiSelect.closeAll();
        
        this.isOpen = true;
        this.multiselectContainer.classList.add('active');
        this.display.classList.add('active');
        this.arrow.classList.add('open');
        
        // Position the dropdown relative to the display element using fixed positioning
        this.repositionDropdown();
        this.dropdown.style.display = 'block';
        this.dropdown.style.visibility = 'visible';
        this.dropdown.style.opacity = '1';
        this.dropdown.classList.add('open');
        console.log('Portal dropdown opened', {
            position: this.dropdown.style.position,
            zIndex: this.dropdown.style.zIndex,
            top: this.dropdown.style.top,
            left: this.dropdown.style.left,
            display: this.dropdown.style.display
        });
    }
    
    close() {
        this.isOpen = false;
        this.multiselectContainer.classList.remove('active');
        this.display.classList.remove('active');
        this.arrow.classList.remove('open');
        
        // Completely remove the portal dropdown from DOM
        if (this.dropdown && this.dropdown.parentNode) {
            this.dropdown.parentNode.removeChild(this.dropdown);
        }
        
        // Recreate a fresh dropdown for next time
        this.createPortalDropdown();
        
        console.log('Portal dropdown closed and removed from DOM');
    }
    
    getSelectedValues() {
        return [...this.selectedValues];
    }
    
    setSelectedValues(values) {
        this.selectedValues = Array.isArray(values) ? [...values] : [];
        this.updateDisplay();
        this.updateHiddenSelect();
        this.renderOptions();
    }
    
    clear() {
        this.selectedValues = [];
        this.close(); // Ensure dropdown is closed
        this.updateDisplay();
        this.updateHiddenSelect();
        this.renderOptions();
    }
    
    destroy() {
        // Clean up the portal dropdown
        if (this.dropdown && this.dropdown.parentNode) {
            this.dropdown.parentNode.removeChild(this.dropdown);
        }
        
        // Remove from global tracking
        const index = CustomMultiSelect.instances.indexOf(this);
        if (index > -1) {
            CustomMultiSelect.instances.splice(index, 1);
        }
    }
}

// Global event listener to close all multiselects when any select/input is focused
document.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('focusin', (e) => {
        // Close all multiselects when focusing on native form elements
        if (e.target.tagName === 'SELECT' || e.target.tagName === 'INPUT') {
            CustomMultiSelect.closeAll();
        }
    });
});

// Make it globally available
window.CustomMultiSelect = CustomMultiSelect;