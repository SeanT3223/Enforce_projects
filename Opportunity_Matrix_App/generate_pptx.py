import pandas as pd
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.enum.text import PP_ALIGN
import random
import os
import sys
import shutil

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

def place_failed_items(slide, failed_items, image_map, column_name, left, top, width, height, placed_items):
    """Place failed items inside the quadrant with random positioning, ignoring central text."""
    box_width = Inches(1.19)
    box_height = Inches(0.17)
    img_width = Inches(0.20)
    img_height = Inches(0.20)

    still_failed = []

    for item in failed_items:
        placed = False
        attempts = 0

        while not placed and attempts < 100000:
            attempts += 1

            # Generate a random position for the text box within the quadrant
            box_left, box_top = get_random_position(left, top, width, height, box_width, box_height)
            new_item = (box_left, box_top, box_width, box_height)

            # Ensure it doesn't overlap with any existing items
            if not overlaps_with_other_items(new_item, placed_items):
                # Extract the image name for the current item
                legend = df[df[column_name] == item]['Legend Mapping'].values
                if len(legend) > 0:
                    legend = legend[0]
                    image_path = image_map.get(legend)

                    if image_path and os.path.exists(image_path):
                        pic_left = box_left - img_width + Inches(0.08)
                        pic_top = box_top + (box_height - img_height) / 2

                        # Add image to the slide
                        slide.shapes.add_picture(image_path, pic_left, pic_top, width=img_width, height=img_height)

                # Create a text box for the failed item
                txBox = slide.shapes.add_textbox(box_left, box_top, box_width, box_height)
                tf = txBox.text_frame
                tf.word_wrap = True

                p = tf.paragraphs[0]
                p.text = str(item)
                p.font.size = Pt(8)
                p.alignment = PP_ALIGN.LEFT

                # Add the text box to the list of placed items
                placed_items.append(new_item)
                placed = True

        if not placed:
            still_failed.append(item)

    # Force place any remaining items with overlaps allowed
    if still_failed:
        print(f"Force placing {len(still_failed)} items in '{column_name}' with overlaps allowed...")
        for item in still_failed:
            # Just place randomly, allowing overlaps
            box_left, box_top = get_random_position(left, top, width, height, box_width, box_height)

            # Extract the image name for the current item
            legend = df[df[column_name] == item]['Legend Mapping'].values
            if len(legend) > 0:
                legend = legend[0]
                image_path = image_map.get(legend)

                if image_path and os.path.exists(image_path):
                    pic_left = box_left - img_width + Inches(0.08)
                    pic_top = box_top + (box_height - img_height) / 2

                    # Add image to the slide
                    slide.shapes.add_picture(image_path, pic_left, pic_top, width=img_width, height=img_height)

            # Create a text box
            txBox = slide.shapes.add_textbox(box_left, box_top, box_width, box_height)
            tf = txBox.text_frame
            tf.word_wrap = True

            p = tf.paragraphs[0]
            p.text = str(item)
            p.font.size = Pt(8)
            p.alignment = PP_ALIGN.LEFT

            print(f"Force placed '{item}' at ({box_left}, {box_top})")

def add_text_boxes(slide, column_name, values, image_map, left, top, width, height, central_text_size, max_retries=100000):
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
                            pic_left = box_left - img_width + Inches(0.08)
                            pic_top = box_top + (box_height - img_height) / 2

                            # Add image to the slide
                            slide.shapes.add_picture(image_path, pic_left, pic_top, width=img_width, height=img_height)

                    # Create a text box
                    txBox = slide.shapes.add_textbox(box_left, box_top, box_width, box_height)
                    tf = txBox.text_frame
                    tf.word_wrap = True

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

    # Place failed items with a second attempt, ignoring central text
    if failed_items:
        print(f"Retrying {len(failed_items)} failed items in '{column_name}' without central text constraint...")
        place_failed_items(slide, failed_items, image_map, column_name, left, top, width, height, placed_items)

def generate_powerpoint(excel_path, output_path, template_path, legend_images_dir):
    """
    Generate PowerPoint from Excel data using a template
    """
    print(f"Reading Excel: {excel_path}")

    # Read Excel file
    global df
    df = pd.read_excel(excel_path)

    print(f"Columns found: {list(df.columns)}")

    # Extract columns of interest
    df_cost_value = df[["Sweet Spot", "Strategic Investment", "Low Hanging Fruit", "Upside Down", "Legend Mapping"]]

    # Load the PowerPoint template
    print(f"Loading template: {template_path}")
    prs = Presentation(template_path)

    # Use the first slide
    slide = prs.slides[0]

    # Define the positions and sizes for each quadrant
    positions = {
        "Sweet Spot": (Inches(1.64 + 0.1), Inches(1.12 + 0.05), Inches(5.3), Inches(2.9)),
        "Strategic Investment": (Inches(7.14 + 0.1), Inches(1.12 + 0.05), Inches(5.3), Inches(2.9)),
        "Low Hanging Fruit": (Inches(1.64 + 0.1), Inches(4.11 + 0.05), Inches(5.3), Inches(2.9)),
        "Upside Down": (Inches(7.14 + 0.1), Inches(4.11 + 0.05), Inches(5.3), Inches(2.9))
    }

    # Define the central text size for each quadrant
    central_text_sizes = {
        "Sweet Spot": {'height': Inches(0.6), 'width': Inches(2.1)},
        "Strategic Investment": {'height': Inches(0.7), 'width': Inches(3.6)},
        "Low Hanging Fruit": {'height': Inches(0.6), 'width': Inches(3.1)},
        "Upside Down": {'height': Inches(0.7), 'width': Inches(2.2)},
    }

    # Image objects
    Image_objects = {
        "People": os.path.join(legend_images_dir, "People.png"),
        "Process": os.path.join(legend_images_dir, "Process.png"),
        "Technology": os.path.join(legend_images_dir, "Technology.png"),
        "Org Structure": os.path.join(legend_images_dir, "Org Structure.png")
    }

    # Iterate through the columns and add text boxes
    for column, (left, top, width, height) in positions.items():
        if column in df_cost_value.columns:
            values = df_cost_value[column]
            print(f"Processing {column}: {len(values.dropna())} items")
            add_text_boxes(slide, column, values, Image_objects, left, top, width, height, central_text_sizes[column])
        else:
            print(f"Column '{column}' not found in DataFrame")

    # Save the PowerPoint presentation
    print(f"Saving output: {output_path}")
    prs.save(output_path)
    print("PowerPoint generated successfully!")

if __name__ == "__main__":
    if len(sys.argv) != 5:
        print("Usage: python generate_pptx.py <excel_path> <output_path> <template_path> <legend_images_dir>")
        sys.exit(1)

    excel_path = sys.argv[1]
    output_path = sys.argv[2]
    template_path = sys.argv[3]
    legend_images_dir = sys.argv[4]

    try:
        generate_powerpoint(excel_path, output_path, template_path, legend_images_dir)
        print("SUCCESS")
    except Exception as e:
        print(f"ERROR: {str(e)}")
        sys.exit(1)
