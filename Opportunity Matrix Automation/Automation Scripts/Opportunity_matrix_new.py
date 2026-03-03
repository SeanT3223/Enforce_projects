import pandas as pd
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.enum.text import PP_ALIGN
from openpyxl import load_workbook
import random
import os
import win32com.client as win32
import time
import sys

def edit_excel_file(path):
    # Load the workbook and select the active sheet
    wb = load_workbook(path)
    ws = wb.active

    # Adding titles to columns E through I
    ws['E1'] = 'Sweet Spot'
    ws['F1'] = 'Strategic Investment'
    ws['G1'] = 'Low Hanging Fruit'
    ws['H1'] = 'Upside Down'
    ws['I1'] = 'Legend Mapping'

    # Adding formulas to the respective columns
    for row in range(2, ws.max_row + 1):
        ws[f'E{row}'] = f'=IF(OR(AND(B{row}="Q",C{row}="H"),AND(B{row}="Q",C{row}="M")),A{row},"")'
        ws[f'F{row}'] = f'=IF(OR(AND(B{row}="L",C{row}="H"),AND(B{row}="M",C{row}="H"),AND(B{row}="L",C{row}="M")),A{row},"")' 
        ws[f'G{row}'] = f'=IF(OR(AND(B{row}="Q",C{row}="L"),AND(B{row}="M",C{row}="M")),A{row},"")'
        ws[f'H{row}'] = f'=IF(OR(AND(B{row}="L",C{row}="L"),AND(B{row}="M",C{row}="L")),A{row},"")'
        ws[f'I{row}'] = f'=VLOOKUP(A{row},A:D,4,FALSE)'

    # Save the workbook
    wb.save(path)
    print("Excel file updated with formulas!")

def recalculate_excel(path):
    """
    Improved version with better error handling and cleanup
    """
    excel = None
    wb = None
    
    try:
        # Open Excel application
        excel = win32.Dispatch('Excel.Application')
        excel.Visible = False  # Hide Excel window
        excel.DisplayAlerts = False  # Prevent Excel pop-ups
        
        # Convert to absolute path to avoid path issues
        abs_path = os.path.abspath(path)
        
        # Open the workbook
        wb = excel.Workbooks.Open(abs_path)
        
        # Wait a moment for Excel to fully load the workbook
        time.sleep(1)
        
        # Force Excel to recalculate all formulas
        # Use Calculate() instead of RefreshAll() for formula recalculation
        excel.Calculate()
        
        # Alternative: you can also use wb.Application.Calculate() or wb.RefreshAll()
        # wb.Application.Calculate()
        
        # Wait for calculation to complete
        time.sleep(1)
        
        # Save the workbook
        wb.Save()
        
        print("Excel file recalculated and saved!")
        
    except Exception as e:
        print(f"Error during Excel operations: {e}")
        
    finally:
        # Cleanup - ensure resources are properly released
        try:
            if wb is not None:
                wb.Close(SaveChanges=False)  # We already saved above
                time.sleep(0.5)  # Give Excel time to close
        except:
            pass  # Ignore errors during cleanup
            
        try:
            if excel is not None:
                excel.Quit()
                time.sleep(0.5)  # Give Excel time to quit
        except:
            pass  # Ignore errors during cleanup
            
        # Force cleanup of COM objects
        if wb is not None:
            del wb
        if excel is not None:
            del excel

def recalculate_excel_alternative(path):
    """
    Alternative approach using openpyxl with formula recalculation
    This avoids COM issues entirely
    """
    try:
        # Load workbook with openpyxl
        wb = load_workbook(path, data_only=False)
        ws = wb.active
        
        # Force recalculation by setting calculation mode
        # Note: openpyxl doesn't actually recalculate formulas,
        # but Excel will recalculate when the file is opened
        
        # Save the file - Excel will recalculate formulas when opened
        wb.save(path)
        print("Excel file updated! Formulas will recalculate when opened in Excel.")
        
    except Exception as e:
        print(f"Error with alternative method: {e}")

# Update the path to your Excel file
path = r"C:\Users\YOUR_USERNAME\Desktop\Opportunity Matrix Automation\Excel_files\Current\Quadrant Data Template vExampleClient.xlsx"

# Call the function to edit the Excel file
edit_excel_file(path)

# Try the improved recalculation method
print("Attempting Excel recalculation...")
recalculate_excel(path)

# If the above fails, you can try the alternative method
# print("Trying alternative method...")
# recalculate_excel_alternative(path)

# Path to the PowerPoint
pp_path = r"C:\Users\YOUR_USERNAME\Desktop\Opportunity Matrix Automation\Powerpoints\Business Value vs. Cost Matrix slides for ExampleUser - R and R Template June 2025 - ExampleClient.pptx"

# Load the Excel file
df = pd.read_excel(path)

# Extract columns of interest
df_cost_value = df[["Sweet Spot", "Strategic Investment", "Low Hanging Fruit", "Upside Down", "Legend Mapping"]]

# Load the PowerPoint presentation
prs = Presentation(pp_path)

# Use the first slide (assuming it is blank or suitable for adding content)
slide = prs.slides[0]

# UPDATED: Define the positions and sizes for each quadrant with new measurements
# Format: (left, top, width, height) - accounting for margins
# Margins: Left=0.1, Right=0.1, Top=0.05, Bottom=0.05
# Usable area: Width=5.3, Height=2.9
positions = {
    "Sweet Spot": (Inches(1.64 + 0.1), Inches(1.12 + 0.05), Inches(5.3), Inches(2.9)),
    "Strategic Investment": (Inches(7.14 + 0.1), Inches(1.12 + 0.05), Inches(5.3), Inches(2.9)),
    "Low Hanging Fruit": (Inches(1.64 + 0.1), Inches(4.11 + 0.05), Inches(5.3), Inches(2.9)),
    "Upside Down": (Inches(7.14 + 0.1), Inches(4.11 + 0.05), Inches(5.3), Inches(2.9))
}

# UPDATED: Define the central text size for each quadrant (proportionally scaled to new dimensions)
# These may need further adjustment based on your central text requirements
central_text_sizes = {
    "Sweet Spot": {'height': Inches(0.6), 'width': Inches(2.1)},
    "Strategic Investment": {'height': Inches(0.7), 'width': Inches(3.6)},
    "Low Hanging Fruit": {'height': Inches(0.6), 'width': Inches(3.1)},
    "Upside Down": {'height': Inches(0.7), 'width': Inches(2.2)},
}

Image_objects = {
    "People": r"C:\Users\YOUR_USERNAME\Desktop\Opportunity Matrix Automation\Legend Images\People.png",
    "Process": r"C:\Users\YOUR_USERNAME\Desktop\Opportunity Matrix Automation\Legend Images\Process.png",
    "Technology": r"C:\Users\YOUR_USERNAME\Desktop\Opportunity Matrix Automation\Legend Images\Technology.png",
    "Org Structure": r"C:\Users\YOUR_USERNAME\Desktop\Opportunity Matrix Automation\Legend Images\Org Structure.png"
}

def overlaps_with_other_items(new_item, placed_items):
    """Check if new_item overlaps with any placed items."""
    new_left, new_top, new_width, new_height = new_item
    for item in placed_items:
        item_left, item_top, item_width, item_height = item
        if not (new_left + new_width <= item_left or
                new_left >= item_left + item_width or
                new_top + new_height <= item_top or
                new_top >= item_top + item_height):
            return True
    return False

def get_random_position(left, top, width, height, box_width, box_height):
    """Generate a random position within the quadrant."""
    max_x = left + width - box_width
    max_y = top + height - box_height
    random_left = random.uniform(left, max_x)
    random_top = random.uniform(top, max_y)
    return random_left, random_top

def add_text_boxes(column_name, values, image_map, left, top, width, height, central_text_size, max_retries=100000):
    # Drop NaN values and get the number of non-NaN values
    values = values.dropna()
    num_boxes = len(values)
    
    if num_boxes == 0:
        print(f"No non-null values to display for column '{column_name}'")
        return
    
    # Calculate the box size
    box_width = Inches(1.19)
    box_height = Inches(.17)
    img_width = Inches(0.20)
    img_height = Inches(0.20)
    
    placed_items = []

    # Calculate the central text's bounding box
    central_left = left + (width - central_text_size['width']) / 2
    central_top = top + (height - central_text_size['height']) / 2
    central_right = central_left + central_text_size['width']
    central_bottom = central_top + central_text_size['height']

    # Track items that fail to place
    failed_items = []

    # Iterate over the values
    for item in values:
        placed = False
        attempts = 0
        
        while not placed and attempts < max_retries:
            attempts += 1
            
            # Generate a random position for the text box
            box_left, box_top = get_random_position(left, top, width, height, box_width, box_height)
            new_item = (box_left, box_top, box_width, box_height)

            # Ensure the text box doesn't overlap with the central text
            if (box_left + box_width <= central_left or
                box_left >= central_right or
                box_top + box_height <= central_top or
                box_top >= central_bottom):
                
                # Ensure it doesn't overlap with other items
                if not overlaps_with_other_items(new_item, placed_items):
                    # Extract the image name for the current item
                    legend = df[df[column_name] == item]['Legend Mapping'].values
                    if len(legend) > 0:
                        legend = legend[0]
                        image_path = image_map.get(legend)

                        if image_path and os.path.exists(image_path):
                            pic_left = box_left - img_width + Inches(0.08)  # Adjust the image's left position
                            pic_top = box_top + (box_height - img_height) / 2  # Center image vertically with the text box
                            
                            # Add image to the slide
                            slide.shapes.add_picture(image_path, pic_left, pic_top, width=img_width, height=img_height)
                    
                    # Create a text box
                    txBox = slide.shapes.add_textbox(box_left, box_top, box_width, box_height)
                    tf = txBox.text_frame
                    tf.word_wrap = True  # Enable text wrapping
                    
                    # Add the item from the column
                    p = tf.paragraphs[0]
                    p.text = str(item)
                    p.font.size = Pt(8)
                    p.alignment = PP_ALIGN.LEFT

                    # Add the text box to the list of placed items
                    placed_items.append(new_item)
                    placed = True

        if not placed:
            failed_items.append(item)
            print(f"Failed to place '{item}' in '{column_name}' after {max_retries} attempts.")
    
    # Place failed items outside the quadrants in a column
    place_failed_items(failed_items, image_map, column_name)

def place_failed_items(failed_items, image_map, column_name):
    """Place failed items inside the relevant quadrant with random positioning."""
    # Box and image dimensions
    box_width = Inches(1.19)
    box_height = Inches(0.17)
    img_width = Inches(0.20)
    img_height = Inches(0.20)

    # Track placed items in this function
    placed_items = []

    # Iterate over the failed items and place them in their respective quadrants
    for item in failed_items:
        placed = False
        attempts = 0
        
        while not placed and attempts < 100000:  # Retry limit
            attempts += 1
            
            # Extract the image name for the current item
            legend = df[df[column_name] == item]['Legend Mapping'].values
            if len(legend) > 0:
                legend = legend[0]
                image_path = image_map.get(legend)

                # Find which quadrant the item belongs to
                if legend == "People":
                    position = positions["Sweet Spot"]
                elif legend == "Process":
                    position = positions["Strategic Investment"]
                elif legend == "Technology":
                    position = positions["Low Hanging Fruit"]
                elif legend == "Org Structure":
                    position = positions["Upside Down"]
                else:
                    continue  # Skip if no valid quadrant is found

                left, top, width, height = position
                
                # Generate a random position for the text box within the quadrant
                box_left, box_top = get_random_position(left, top, width, height, box_width, box_height)

                # Ensure it doesn't overlap with any existing items
                new_item = (box_left, box_top, box_width, box_height)
                if not overlaps_with_other_items(new_item, placed_items):
                    # Add the image if available
                    if image_path and os.path.exists(image_path):
                        pic_left = box_left - img_width + Inches(0.08)  # Adjust the image's left position
                        pic_top = box_top + (box_height - img_height) / 2  # Center image vertically with the text box

                        # Add image to the slide
                        slide.shapes.add_picture(image_path, pic_left, pic_top, width=img_width, height=img_height)

                    # Create a text box for the failed item
                    txBox = slide.shapes.add_textbox(box_left, box_top, box_width, box_height)
                    tf = txBox.text_frame
                    tf.word_wrap = True  # Enable text wrapping

                    p = tf.paragraphs[0]
                    p.text = str(item)
                    p.font.size = Pt(8)
                    p.alignment = PP_ALIGN.LEFT

                    # Add the text box to the list of placed items
                    placed_items.append(new_item)
                    placed = True

        if not placed:
            print(f"Failed to place '{item}' in '{column_name}' after 100000 attempts.")

# Iterate through the columns and add text boxes
for column, (left, top, width, height) in positions.items():
    if column in df_cost_value.columns:
        values = df_cost_value[column]
        add_text_boxes(column, values, Image_objects, left, top, width, height, central_text_sizes[column])
    else:
        print(f"Column '{column}' not found in DataFrame")

# Save the PowerPoint presentation
prs.save(pp_path)

print("PowerPoint updated and saved!")