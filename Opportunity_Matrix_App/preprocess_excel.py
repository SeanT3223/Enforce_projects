import pandas as pd
from openpyxl import load_workbook
import win32com.client as win32
import time
import os
import sys

def edit_excel_file(path):
    """Add classification columns and formulas to the Excel file"""
    try:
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
        return True
    except Exception as e:
        print(f"Error editing Excel file: {e}")
        return False

def recalculate_excel(path):
    """Recalculate Excel formulas using COM automation"""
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
        excel.Calculate()

        # Wait for calculation to complete
        time.sleep(1)

        # Save the workbook
        wb.Save()

        print("Excel file recalculated and saved!")
        return True

    except Exception as e:
        print(f"Error during Excel operations: {e}")
        return False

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

if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python preprocess_excel.py <excel_file_path>")
        sys.exit(1)

    excel_path = sys.argv[1]

    if not os.path.exists(excel_path):
        print(f"Error: File not found: {excel_path}")
        sys.exit(1)

    # Step 1: Add formulas
    if not edit_excel_file(excel_path):
        print("Failed to add formulas to Excel file")
        sys.exit(1)

    # Step 2: Recalculate formulas
    if not recalculate_excel(excel_path):
        print("Failed to recalculate Excel formulas")
        sys.exit(1)

    print("Excel preprocessing completed successfully!")
    sys.exit(0)
