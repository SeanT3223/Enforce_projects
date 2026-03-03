import argparse
import os
import sys
from excel_upload_functions import upload_freshdesk_excel_to_db, upload_mavenlink_excel_to_db

def main():
    parser = argparse.ArgumentParser(description='Upload an existing Excel file to database')
    parser.add_argument('file', help='Path to the Excel file to upload')
    parser.add_argument('--type', choices=['freshdesk', 'mavenlink'], required=True, 
                      help='Type of data (freshdesk or mavenlink)')
    
    args = parser.parse_args()
    
    # Verify the file exists
    if not os.path.exists(args.file):
        print(f"Error: File {args.file} does not exist.")
        return 1
        
    print(f"Uploading {args.type} data from {args.file} to database...")
    
    if args.type.lower() == 'freshdesk':
        success = upload_freshdesk_excel_to_db(args.file)
    elif args.type.lower() == 'mavenlink':
        success = upload_mavenlink_excel_to_db(args.file)
    
    if success:
        print(f"Successfully uploaded {args.file} to database!")
        return 0
    else:
        print(f"Failed to upload {args.file} to database.")
        return 1

if __name__ == "__main__":
    sys.exit(main())
