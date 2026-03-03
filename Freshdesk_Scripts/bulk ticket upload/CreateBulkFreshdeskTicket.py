# freshdesk bulk ticket upload script
# created by Original Author with some code taken from YOUR_DB_USER

import requests
import time
from datetime import datetime
import os
import logging
import argparse
import pandas as pd

# Configuration
MAX_WORKERS = 10
LOG_DIR = 'logs'
LOG_FILE = os.path.join(LOG_DIR, 'create_bulk_fd_ticket.log')
CACHE_DIR = 'cache'

# API credentials
FRESHDESK_DOMAIN = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
FRESHDESK_API_KEY = "YOUR_FRESHDESK_API_KEY"

# Setup logging
def setup_logging(filename, log_level=logging.INFO):
    """Set up logging configuration"""
    os.makedirs(LOG_DIR, exist_ok=True)
    
    logging.basicConfig(
        level=log_level,
        format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
        handlers=[
            logging.FileHandler(os.path.join(LOG_DIR, f"create_bulk_fd_ticket - \'{filename}\'.log")),
            logging.StreamHandler()
        ]
    )
    return logging.getLogger(f"create_bulk_fd_ticket - {filename}")

class FreshdeskClient:
    """Client for interacting with the Freshdesk API"""
    
    def __init__(self, domain, api_key, logger):
        self.domain = domain
        self.api_key = api_key
        self.base_url = f"https://{domain}/api/v2"
        self.logger = logger
    
    def _request(self, endpoint, method="GET", params=None, data=None):
        """Make a request to the Freshdesk API with retry logic"""
        url = f"{self.base_url}/{endpoint}"
        max_retries = 3
        retry_count = 0
        
        while retry_count < max_retries:
            try:
                self.logger.debug(f"Sending {method} request to {endpoint}")
                
                if method == "GET":
                    response = requests.get(url, auth=(self.api_key, 'X'), params=params, timeout=30)
                elif method == "POST":
                    response = requests.post(url, auth=(self.api_key, 'X'), json=data, timeout=30)
                elif method == "PUT":
                    response = requests.put(url, auth=(self.api_key, 'X'), json=data, timeout=30)
                elif method == "DELETE":
                    response = requests.delete(url, auth=(self.api_key, 'X'), timeout=30)
                else:
                    raise ValueError(f"Unsupported HTTP method: {method}")
                
                self.logger.debug(response.content)
                
                # Handle rate limiting
                if response.status_code == 429:
                    retry_after = int(response.headers.get('Retry-After', 60))
                    self.logger.warning(f"Rate limit hit. Waiting for {retry_after} seconds...")
                    time.sleep(retry_after)
                    retry_count += 1
                    continue
                
                # Handle errors
                if response.status_code not in [200, 201]:
                    self.logger.error(f"API error: HTTP {response.status_code}, {response.text}")
                    
                    retry_count += 1
                    if retry_count < max_retries:
                        wait_time = 2 ** retry_count
                        self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                        time.sleep(wait_time)
                    continue
                
                return response.json() if response.content else None
            
            except requests.exceptions.RequestException as e:
                self.logger.error(f"Request error: {e}")
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                    time.sleep(wait_time)
                else:
                    self.logger.error(f"Max retries reached for endpoint {endpoint}")
                    return None
        
    def create_ticket(self, data):
        endpoint = f"tickets"

        response = self._request(endpoint, method="POST", data=data)
        
        #todo: might need to change the logic in the if statement here
        if response:
            self.logger.info(f"Successfully created ticket {data["subject"]} with id {response["id"]}")
            return True
        else:
            self.logger.error(f"Failed to create ticket {data["subject"]}")
            return False
    
    def find_agent(self, agent_email):
        endpoint = f"agents"

        response = self._request(endpoint, method="GET", params={"email": agent_email})

        if response:
            self.logger.debug(f"Successfully found agent {agent_email}: id {response[0]["id"]}")
            return response[0]["id"]
        else:
            self.logger.debug(f"Could not find agent {agent_email}")
            return 0

#main function for ticket creation
def bulk_upload_tickets(logger, input_filename, debug=False, dry_run=True):
    #initialize
    logger.info("Starting bulk ticket creation process")
    freshdesk_client = FreshdeskClient(FRESHDESK_DOMAIN, FRESHDESK_API_KEY, logger)
    ticketInput = pd.read_excel(input_filename,sheet_name="Input")
    logger.info(f"Found {len(ticketInput)} tickets to create")
    ticketInputDict = ticketInput.to_dict(orient="records")
    create_count = 0
    warning_count = 0
    error_count = 0
    #simple cache for freshdesk agents
    agent_cache = {}

    for ticket in ticketInputDict:
        #refresh ticket data
        data = {"source": 3, "custom_fields": {}}

        #title
        if not pd.isnull(ticket["Ticket Title"]):
            data["subject"] = ticket["Ticket Title"]
        else:
            logger.error(f"Cannot create a ticket without a name")
            error_count = error_count + 1
            continue

        if ticket["Ticket Title"] == "Example Ticket":
            logger.debug("Skipping example ticket")
            continue

        #email
        if not pd.isnull(ticket["Client Contact Email"]):
            data["email"] = ticket["Client Contact Email"]
        else:
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to missing Client Contact Email")
            error_count = error_count + 1
            continue

        #description
        if not pd.isnull(ticket["Ticket Body"]):
            data["description"] = ticket["Ticket Body"]
        else:
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to missing Ticket Body")
            error_count = error_count + 1
            continue

        #company id, if there is one
        if not pd.isnull(ticket["Company ID"]):
            data["company_id"] = ticket["Company ID"]

        #etc date, if there is one
        if not pd.isnull(ticket["ETC Date"]):
            try:
                data["custom_fields"]["cf_etc"] = ticket["ETC Date"].to_pydatetime().strftime('%Y-%m-%d')
            except:
                logger.warning(f"Could not populate ETC Date field for ticket \"{ticket["Ticket Title"]}\" due to invalid value in ETC Date field")
                warning_count = warning_count + 1

        #hours estimate, if there is one
        if not pd.isnull(ticket["Hours Estimate"]):
            data["custom_fields"]["cf_hours_estimate"] = str(ticket["Hours Estimate"])

        #status
        try:
            ticket["Status"] = (ticket["Status"].lower()).strip()
        except:
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Status field")
            error_count = error_count + 1
            continue
        match ticket["Status"]:
            case "open":
                data["status"] = 2
            case "pending":
                data["status"] = 3
            case "waiting on customer":
                data["status"] = 6
            case "pending meeting":
                data["status"] = 9
            case "waiting on third party":
                data["status"] = 7
            case "on hold":
                data["status"] = 8
            case "closed":
                data["status"] = 5
            case "contract hold":
                data["status"] = 11
            case "canceled":
                data["status"] = 12
            case "unresponsive":
                data["status"] = 13
            case "completed":
                data["status"] = 14
            case "future":
                data["status"] = 15
            case "future start":
                data["status"] = 15
            case "resolved":
                data["status"] = 4
            case _:
                logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Status field")
                error_count = error_count + 1
                continue

        #type
        try:
            ticket["Type"] = (ticket["Type"].lower()).strip()
        except:
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Type field")
            error_count = error_count + 1
            continue
        match ticket["Type"]:
            case "none":
                data["type"] = "None"
            case "benefits":
                data["type"] = "Benefits"
            case "integrations":
                data["type"] = "Integrations"
            case "general ledger":
                data["type"] = "General Ledger"
            case "core hr":
                data["type"] = "Core HR"
            case "payroll":
                data["type"] = "Payroll"
            case "project management":
                data["type"] = "Project Management"
            case "data":
                data["type"] = "Data"
            case "talent":
                data["type"] = "Talent"
            case "reporting":
                data["type"] = "Reporting"
            case "wfm":
                data["type"] = "WFM"
            case _:
                logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Type field")
                error_count = error_count + 1
                continue
        
        #sub-domain-reporting, if the type is reporting
        #type name was already cleaned in previous step
        if ticket["Type"] == "reporting" and pd.isnull(ticket["Sub-Domain-Reporting"]):
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to missing Sub-Domain-Reporting when the type is Reporting")
            error_count = error_count + 1
            continue
        elif ticket["Type"] == "reporting" and not pd.isnull(ticket["Sub-Domain-Reporting"]):
            ticket["Sub-Domain-Reporting"] = (ticket["Sub-Domain-Reporting"].lower()).strip()
            match ticket["Sub-Domain-Reporting"]:
                case "benefits":
                    data["custom_fields"]["cf_subdomain194446"] = "Benefits"
                case "wfm":
                    data["custom_fields"]["cf_subdomain194446"] = "WFM"
                case "payroll":
                    data["custom_fields"]["cf_subdomain194446"] = "Payroll"
                case "talent":
                    data["custom_fields"]["cf_subdomain194446"] = "Talent"
                case "core hr":
                    data["custom_fields"]["cf_subdomain194446"] = "Core HR"
                case _:
                    logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Sub-Domain-Reporting field")
                    error_count = error_count + 1
                    continue
        
        #sub-domain-talent, if the type is talent
        #type name was already cleaned in previous step
        if ticket["Type"] == "talent" and pd.isnull(ticket["Sub-Domain-Talent"]):
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to missing Sub-Domain-Talent when the type is Talent")
            error_count = error_count + 1
            continue
        elif ticket["Type"] == "talent" and not pd.isnull(ticket["Sub-Domain-Talent"]):
            ticket["Sub-Domain-Talent"] = (ticket["Sub-Domain-Talent"].lower()).strip()
            match ticket["Sub-Domain-Talent"]:
                case "document management":
                    data["custom_fields"]["cf_subdomain944062"] = "Document Management"
                case "compensation":
                    data["custom_fields"]["cf_subdomain944062"] = "Compensation"
                case "onboarding":
                    data["custom_fields"]["cf_subdomain944062"] = "Onboarding"
                case "recruiting":
                    data["custom_fields"]["cf_subdomain944062"] = "Recruiting"
                case "performance management":
                    data["custom_fields"]["cf_subdomain944062"] = "Performance Management"
                case "learning":
                    data["custom_fields"]["cf_subdomain944062"] = "Learning"
                case _:
                    logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Sub-Domain-Talent field")
                    error_count = error_count + 1
                    continue

        #group_id
        try:
            ticket["Group"] = (ticket["Group"].lower()).strip()
        except:
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Group field")
            error_count = error_count + 1
            continue
        match ticket["Group"]:
            case "imp":
                data["group_id"] = FRESHDESK_GROUP_ID_1
            case "kt":
                data["group_id"] = FRESHDESK_GROUP_ID_2
            case "mas":
                data["group_id"] = FRESHDESK_GROUP_ID_3
            case "open enrollment":
                data["group_id"] = FRESHDESK_GROUP_ID_4
            case "opt":
                data["group_id"] = FRESHDESK_GROUP_ID_5
            case "tam":
                data["group_id"] = FRESHDESK_GROUP_ID_6
            case _:
                logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Group field")
                error_count = error_count + 1
                continue
        
        #implementation task, if the group is imp
        #group name was already cleaned in previous step
        if ticket["Group"] == "imp" and pd.isnull(ticket["Implementation Task"]):
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to missing Implementation Task when the group is IMP")
            error_count = error_count + 1
            continue
        elif ticket["Group"] == "imp" and not pd.isnull(ticket["Implementation Task"]):
            ticket["Implementation Task"] = (ticket["Implementation Task"].lower()).strip()
            match ticket["Implementation Task"]:
                case "golive":
                    data["custom_fields"]["cf_implementation_task50754"] = "GoLive"
                case "uat":
                    data["custom_fields"]["cf_implementation_task50754"] = "UAT"
                case "parallel":
                    data["custom_fields"]["cf_implementation_task50754"] = "Parallel"
                case "configuration":
                    data["custom_fields"]["cf_implementation_task50754"] = "Configuration"
                case _:
                    logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Implementation Task field")
                    error_count = error_count + 1
                    continue
            
        #optimization task, if the group is opt
        #group name was already cleaned in previous step
        if ticket["Group"] == "opt" and pd.isnull(ticket["Optimization Task"]):
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to missing Optimization Task when the group is OPT")
            error_count = error_count + 1
            continue
        elif ticket["Group"] == "opt" and not pd.isnull(ticket["Optimization Task"]):
            ticket["Optimization Task"] = (ticket["Optimization Task"].lower()).strip()
            match ticket["Optimization Task"]:
                case "x-ray":
                    data["custom_fields"]["cf_optimization_task"] = "X-Ray"
                case "xray":
                    data["custom_fields"]["cf_optimization_task"] = "X-Ray"
                case "phase 1":
                    data["custom_fields"]["cf_optimization_task"] = "Phase 1"
                case "phase 2":
                    data["custom_fields"]["cf_optimization_task"] = "Phase 2"
                case "independent":
                    data["custom_fields"]["cf_optimization_task"] = "Independent"
                case _:
                    logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Optimization Task field")
                    error_count = error_count + 1
                    continue

        #priority
        try:
            ticket["Priority"] = (ticket["Priority"].lower()).strip()
        except:
            logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Priority field")
            error_count = error_count + 1
            continue
        match ticket["Priority"]:
            case "low":
                data["priority"] = 1
            case "medium":
                data["priority"] = 2
            case "high":
                data["priority"] = 3
            case "urgent":
                data["priority"] = 4
            case _:
                logger.error(f"Could not create ticket \"{ticket["Ticket Title"]}\" due to invalid value in Priority field")
                error_count = error_count + 1
                continue
        
        #hard deadline, if there is one
        if not pd.isnull(ticket["Hard Deadline"]):
            ticket["Hard Deadline"] = (ticket["Hard Deadline"].lower()).strip()
            match ticket["Hard Deadline"]:
                case "yes":
                    data["custom_fields"]["cf_does_this_have_a_hard_deadline"] = "Yes"
                case "no":
                    data["custom_fields"]["cf_does_this_have_a_hard_deadline"] = "No"
                case _:
                    logger.warning(f"Could not populate Hard Deadline field for ticket \"{ticket["Ticket Title"]}\" due to invalid value in Hard Deadline field")
                    warning_count = warning_count + 1

        #responder_id, if there is one
        if not pd.isnull(ticket["Agent Email"]):
            #look for agent in cache
            if (ticket["Agent Email"]) in agent_cache:
                data["responder_id"] = agent_cache[ticket["Agent Email"]]
            #otherwise, need to retrieve agent id
            else:
                found_agent = freshdesk_client.find_agent(ticket["Agent Email"])
                if found_agent != 0:
                    agent_cache[ticket["Agent Email"]] = found_agent
                    data["responder_id"] = agent_cache[ticket["Agent Email"]]
                else:
                    #if no match is found the ticket will be created without an agent
                    logger.warning(f"Could not find agent \"{ticket["Agent Email"]}\" for ticket \"{ticket["Ticket Title"]}\", ticket will be created unassigned")
                    warning_count = warning_count + 1

        #remove custom_fields if it was empty
        if not data["custom_fields"]:
            del data["custom_fields"]

        #if in debug mode, output the mapped data
        if debug:
            logger.debug(data)
        
        #create post request only if dry run is false (true by default, for now)
        if not dry_run:
            api_result = freshdesk_client.create_ticket(data)
            if api_result == False:
                error_count = error_count + 1
            else: 
                create_count = create_count + 1
    return create_count, warning_count, error_count

if __name__ == "__main__":    
    parser = argparse.ArgumentParser(description='Bulk create Freshdesk tickets')
    parser.add_argument('--filename', help='The Excel Spreadsheet input file')
    parser.add_argument('--dry-run', action='store_true', help='Perform a dry run without creating tickets')
    parser.add_argument('--debug', action='store_true', help='Enable debug logging')
    
    args = parser.parse_args()
    
    # Setup logging
    log_level = logging.DEBUG if args.debug else logging.INFO
    logger = setup_logging(args.filename, log_level)
    
    try:
        start_time = time.time()
        logger.info("=" * 80)
        logger.info(f"Starting ticket creation script at {datetime.now()}")

        create_count, warning_count, error_count = bulk_upload_tickets(logger, input_filename=args.filename, debug=args.debug, dry_run=args.dry_run)
        
        elapsed_time = time.time() - start_time
        logger.info(f"Script completed in {elapsed_time:.2f} seconds")
        logger.info(f"Results: Created {create_count} tickets, Errors: {error_count}, Warnings: {warning_count}")
        logger.info("=" * 80)
        
    except KeyboardInterrupt:
        logger.warning("Script interrupted by user")
    except Exception as e:
        logger.exception(f"Script failed with error: {e}")