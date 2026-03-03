import React, { useState, useEffect, useRef } from 'react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// Safe function to get the finalY value with fallback
const getFinalY = (doc, defaultY = 0) => {
  return doc.previousAutoTable && doc.previousAutoTable.finalY 
    ? doc.previousAutoTable.finalY 
    : defaultY;
};

const ClientHoursDashboard = () => {
  const [clientData, setClientData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedClient, setSelectedClient] = useState(null);
  const [ticketData, setTicketData] = useState([]);
  const [monthlyData, setMonthlyData] = useState([]);
  const [filterStatus, setFilterStatus] = useState('in-progress');
  const [viewMode, setViewMode] = useState('grid'); // 'grid' or 'chart'
  const [searchTerm, setSearchTerm] = useState('');
  const [expandedClients, setExpandedClients] = useState({});
  const [capValues, setCapValues] = useState(false);
  const [showTicketHours, setShowTicketHours] = useState(true); // Default to showing ticket hours
  const [monthsToShow, setMonthsToShow] = useState(6); // Default to 6 months
  const [ticketGroupFilter, setTicketGroupFilter] = useState('all'); // 'all', 'TAM', or 'MAS' - for special case clients
  
  const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#A28DFF'];
  
  // Fetch data from API
  const fetchData = async () => {
    try {
      setLoading(true);
      console.log("Fetching data from API...");
      
      // API base URL - replace with your actual backend URL if different
      const baseUrl = '';
      
      // Fetch clients data
      console.log("Fetching clients from:", `${baseUrl}/api/client-hours`);
      const clientsResponse = await fetch(`${baseUrl}/api/client-hours`);
      
      if (!clientsResponse.ok) {
        console.error("Client response not OK:", clientsResponse.status, clientsResponse.statusText);
        throw new Error(`Failed to fetch client data: ${clientsResponse.status}`);
      }
      
      const clientsData = await clientsResponse.json();
      console.log("Received clients data:", clientsData);
      
      // Convert string numbers to actual numbers if needed
      const formattedClientData = clientsData.map(client => ({
        ...client,
        Allocated_Hours: Number(client.Allocated_Hours || 0),
        Used_Hours: Number(client.Used_Hours || 0),
        Remaining_Hours: Number(client.Remaining_Hours || 0),
        Rollover_Hours: Number(client.Rollover_Hours || 0),
        Low_Hours_Alert: Number(client.Low_Hours_Alert || 0),
        Renewal_Day: client.Renewal_Day !== null ? Number(client.Renewal_Day) : null
      }));
      
      // Set state with the fetched data
      setClientData(formattedClientData);
      
      // Optionally fetch tickets and monthly data, but don't block the dashboard on them
      fetchAdditionalData(baseUrl);
      
      setLoading(false);
    } catch (err) {
      console.error("Error in fetchData:", err);
      setError(`Failed to fetch data: ${err.message}`);
      setLoading(false);
    }
  };
  
  // Separate function to fetch additional data without blocking the main dashboard
  const fetchAdditionalData = async (baseUrl) => {
    try {
      // Fetch tickets data
      console.log("Fetching tickets from:", `${baseUrl}/api/tickets`);
      const ticketsResponse = await fetch(`${baseUrl}/api/tickets`);
      
      if (ticketsResponse.ok) {
        const ticketsData = await ticketsResponse.json();
        console.log("Received tickets data:", ticketsData);
        setTicketData(ticketsData || []);
      } else {
        console.warn("Tickets response not OK:", ticketsResponse.status, ticketsResponse.statusText);
        setTicketData([]);
      }
    } catch (ticketError) {
      console.warn("Error fetching tickets:", ticketError);
      setTicketData([]);
    }
    
    try {
      // Fetch monthly tracking data
      console.log("Fetching monthly data from:", `${baseUrl}/api/monthly-tracking`);
      const monthlyResponse = await fetch(`${baseUrl}/api/monthly-tracking`);
      
      if (monthlyResponse.ok) {
        const monthlyData = await monthlyResponse.json();
        console.log("Received monthly data:", monthlyData);
        setMonthlyData(monthlyData || []);
      } else {
        console.warn("Monthly data response not OK:", monthlyResponse.status, monthlyResponse.statusText);
        setMonthlyData([]);
      }
    } catch (monthlyError) {
      console.warn("Error fetching monthly data:", monthlyError);
      setMonthlyData([]);
    }
  };

  useEffect(() => {
    fetchData();
    
    // In a real app, you might want to set up a refresh interval
    const intervalId = setInterval(fetchData, 300000); // refresh every 5 minutes
    
    return () => clearInterval(intervalId);
  }, []); // Fixed: removed fetchData from dependencies since it's defined inside the component

  const handleClientSelect = (client) => {
    const clientId = client.Client_id;
    
    // Create a new expanded clients object
    const newExpandedClients = {};
    
    // If the client was already expanded, we'll close it
    // Otherwise, we'll open this one and close any others
    if (expandedClients[clientId]) {
      // If already expanded, just close it
      setExpandedClients({});
      setSelectedClient(null);
    } else {
      // Close any previously opened clients and open this one
      newExpandedClients[clientId] = true;
      setExpandedClients(newExpandedClients);
      setSelectedClient(client);
      
      // Scroll to the details after the state has updated and component has re-rendered
      setTimeout(() => {
        // Find the element to scroll to (will be created after render)
        const detailsElement = document.getElementById(`client-details-${clientId}`);
        if (detailsElement) {
          detailsElement.scrollIntoView({ 
            behavior: 'smooth', 
            block: 'center' 
          });
        }
      }, 150); // Small delay to ensure component has rendered
    }
  };
  
  // Helper to find the correct status field in a ticket
  const findStatusField = (ticket) => {
    if (!ticket) return null;
    
    // Check these field names in order of priority
    const possibleFields = ['Status', 'status', 'ticket_status', 'state'];
    
    for (const field of possibleFields) {
      if (ticket[field] !== undefined) {
        return field;
      }
    }
    
    return null;
  };
  
  // Helper to get ticket status in a consistent way
  const getTicketStatus = (ticket) => {
    if (!ticket) return 'Unknown';
    
    const statusField = findStatusField(ticket);
    return statusField ? ticket[statusField] : 'Unknown';
  };
  
  // Find the update date for a ticket
  const getTicketUpdateDate = (ticket) => {
    // Make sure we're specifically targeting the correct field
    if (ticket.Updated_at) {
      return parseDate(ticket.Updated_at);
    }
    
    // Try alternative field names as backup
    const possibleFields = ['updated_at', 'LastUpdated', 'Update_Date', 'Last_Update'];
    for (const field of possibleFields) {
      if (ticket[field]) {
        return parseDate(ticket[field]);
      }
    }
    
    // Fallback to created date if no update date found
    if (ticket.Created_at) {
      return parseDate(ticket.Created_at);
    }
    
    // Return null if no suitable date found
    return null;
  };

  // Export client details to PDF
  const exportClientToPDF = (client) => {
    if (!client) return;
    
    // Get ticket data - all tickets, not just visible ones
    const tickets = getFilteredTickets();
    
    // Create document
    const doc = new jsPDF();
    
    // Add title and header
    doc.setFontSize(18);
    doc.setTextColor(44, 62, 80); // Dark blue-gray
    doc.text(`${client.Client_Name} - Client Report`, 14, 20);
    
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100); // Gray
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 28);
    
    // Draw a divider line
    doc.setDrawColor(220, 220, 220); // Light gray
    doc.setLineWidth(0.5);
    doc.line(14, 32, 196, 32);
    
    // Client summary section
    doc.setFontSize(14);
    doc.setTextColor(41, 128, 185); // Blue
    doc.text('Client Summary', 14, 42);
    
    // Create a summary table for better layout
    // Fixed starting position for the first table
    const summaryStartY = 46;
    
    // Build summary body for individual service entry
    const summaryBody = [
      ['Service Type', client.Group || 'VIP'],
      ['Client ID', client.Client_id],
      ...(client.Team_Lead ? [['Team Lead', client.Team_Lead]] : []),
      ['Monthly Allocation', `${client.Allocated_Hours} hours`],
      ['Used Hours', `${getDisplayUsedHours(client).toFixed(1)} hours`],
      ['Remaining Hours', `${getDisplayRemainingHours(client).toFixed(1)} hours`],
      ['Previous Rollover', `${client.Rollover_Hours} hours`],
      ['Renewal Day', addOrdinalSuffix(client.Renewal_Day) || 'N/A'],
      ['Status', client.Low_Hours_Alert === 1 ? 'Low Hours Alert' : 'Hours OK'],
      ['Usage Percentage', `${getUsagePercentage(client)}%`]
    ];

    // Add note if this is part of a group
    if (client.isPartOfGroup) {
      summaryBody.push(['', '']);
      summaryBody.push(['Note', `This is entry ${client.positionInGroup + 1} of ${client.groupSize} for ${client.Client_Name}`]);
    }

    autoTable(doc, {
      startY: summaryStartY,
      head: [['Category', 'Value']],
      body: summaryBody,
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 4 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 50 },
        1: { cellWidth: 'auto' }
      },
      headStyles: { fillColor: [41, 128, 185], textColor: 255 }
    });

    // ============ PAGE 2: Open Ticket Hours by Type + Monthly Usage History ============
    doc.addPage();

    // Open Ticket Hours by Type section
    doc.setFontSize(14);
    doc.setTextColor(41, 128, 185); // Blue
    doc.text('Open Ticket Hours by Type', 14, 20);

    // Get ticket hours by type data
    const ticketHoursByType = prepareTicketHoursByType(client);

    // Check if we have ticket hours data
    let ticketTypeTableEndY = 35;
    if (ticketHoursByType.length > 0 && ticketHoursByType[0].name !== 'No ticket hours recorded') {
      // Calculate total hours for percentage calculation
      const totalTicketHours = ticketHoursByType.reduce((sum, item) => sum + item.value, 0);

      // Prepare data for table
      const ticketTypeData = [
        ['Type', 'Hours', 'Percentage']
      ];

      ticketHoursByType.forEach(item => {
        const percentage = totalTicketHours > 0 ? ((item.value / totalTicketHours) * 100).toFixed(1) : '0.0';
        ticketTypeData.push([
          item.name,
          item.value.toFixed(1),
          `${percentage}%`
        ]);
      });

      autoTable(doc, {
        startY: 25,
        head: [ticketTypeData[0]],
        body: ticketTypeData.slice(1),
        theme: 'striped',
        styles: { fontSize: 10, cellPadding: 4 },
        headStyles: { fillColor: [41, 128, 185], textColor: 255 }
      });

      ticketTypeTableEndY = getFinalY(doc, 80);
    } else {
      // No ticket hours data available
      doc.setFontSize(10);
      doc.setTextColor(100, 100, 100); // Gray
      doc.text('No open ticket hours recorded for this client.', 14, 30);
      ticketTypeTableEndY = 40;
    }

    // Add separator line before monthly trends
    const separatorY = ticketTypeTableEndY + 15;
    doc.setDrawColor(220, 220, 220); // Light gray
    doc.setLineWidth(0.5);
    doc.line(14, separatorY, 196, separatorY);

    // Monthly Trends section (if available)
    const monthlySectionY = separatorY + 15;
    if (monthlyData && monthlyData.length > 0) {
      const filteredMonthlyData = monthlyData.filter(data => data.Client_id === client.Client_id);

      if (filteredMonthlyData.length > 0) {
        doc.setFontSize(14);
        doc.setTextColor(41, 128, 185); // Blue
        doc.text('Monthly Usage History (All Available Months)', 14, monthlySectionY);

        // Prepare monthly data for table - REMOVING ROLLOVER column as requested
        const monthlyTableHead = [['Month/Year', 'Allocated', 'Used', 'Remaining']];
        const monthlyTableBody = filteredMonthlyData
        // Sort by date (oldest first for PDF)
        .sort((a, b) => {
          const aVal = (Number(a.Year) * 100) + Number(a.Month);
          const bVal = (Number(b.Year) * 100) + Number(b.Month);
          return aVal - bVal;
        })
        .map(data => {
          // Get base values
          const allocated = Number(data.Allocated_Hours || 0);
          const used = Number(data.Used_Hours || 0);
          const remaining = Number(data.Remaining_Hours || 0);

          // Apply capping if client mode is enabled
          const displayUsed = capValues ? Math.min(used, allocated) : used;
          const displayRemaining = capValues ? Math.max(0, remaining) : remaining;

          // Create the month names array for better formatting
          const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          const monthName = monthNames[Number(data.Month) - 1];

          return [
            `${monthName} ${data.Year}`,
            allocated.toFixed(1),
            displayUsed.toFixed(1),
            displayRemaining.toFixed(1)
          ];
        });

        autoTable(doc, {
          startY: monthlySectionY + 8,
          head: monthlyTableHead,
          body: monthlyTableBody,
          theme: 'striped',
          styles: { fontSize: 10, cellPadding: 4 },
          headStyles: { fillColor: [41, 128, 185], textColor: 255 }
        });
      }
    }

    // ============ PAGE 3: Recent Tickets ============
    doc.addPage();
    
    // Reset Y position for the new page
    let ticketsSectionY = 15;
    
    // Tickets table with autotable
    doc.setFontSize(14);
    doc.setTextColor(41, 128, 185); // Blue
    doc.text('Recent Tickets', 14, ticketsSectionY);
    
    // Add client name as subtitle
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100); // Gray
    doc.text(`${client.Client_Name}`, 14, ticketsSectionY + 6);
    
    ticketsSectionY += 12; // Adjust position for the table
    
    if (tickets.length === 0) {
      doc.setFontSize(10);
      doc.setTextColor(100, 100, 100); // Gray
      doc.text('No tickets available for this client with the current filters.', 14, ticketsSectionY);
    } else {
      // Prepare table columns - making sure they fit on the page
      const tableColumns = [
        { header: 'ID', dataKey: 'id' },
        { header: 'Subject', dataKey: 'subject' },
        { header: 'Status', dataKey: 'status' },
        { header: 'Type', dataKey: 'type' },
        { header: 'Created On', dataKey: 'created' },
        { header: 'Created By', dataKey: 'creator' },
        { header: 'ETC Date', dataKey: 'etc' },
        ...(showTicketHours ? [{ header: 'Ticket Hours', dataKey: 'ticketHours' }] : [])
      ];

      // Then modify the tableRows accordingly:
      const tableRows = tickets.map(ticket => {
        // For the subject, limit to a reasonable length with ellipsis
        let subject = ticket.Subject || '(No Subject)';
        if (subject.length > 40) {
          subject = subject.substring(0, 37) + '...';
        }
        
        return {
          id: ticket.Ticket_id,
          subject: subject,
          status: getTicketStatus(ticket),
          type: ticket.Type,
          created: formatDate(ticket.Created_at),
          creator: ticket.contact_name,
          etc: formatDate(ticket['ETC Date'], true),
          ...(showTicketHours ? { ticketHours: ticket.Ticket_hours ? ticket.Ticket_hours.toFixed(1) : '0.0' } : {})
        };
      });
      
      // Generate the tickets table with autotable - handles pagination automatically
      autoTable(doc, {
        startY: ticketsSectionY,
        columns: tableColumns,
        body: tableRows,
        margin: { top: 10 },
        styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
        columnStyles: {
          id: { cellWidth: 15 },
          subject: { cellWidth: 50 }, // Make this much wider
          status: { cellWidth: 18 },
          type: { cellWidth: 18 },
          created: { cellWidth: 25 },
          creator: { cellWidth: 25 },
          etc: { cellWidth: 25 },
          ticketHours: { cellWidth: 16}
        },
        headStyles: { fillColor: [41, 128, 185], textColor: 255 },
        didDrawPage: (data) => {
          // Header on each page
          doc.setFontSize(8);
          doc.setTextColor(100, 100, 100);
          doc.text(`${client.Client_Name} - Page ${doc.internal.getNumberOfPages()}`, data.settings.margin.left, 7);
        }
      });
    }
    
    // Add page numbers at the bottom
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(100, 100, 100);
      doc.text(`Page ${i} of ${pageCount}`, doc.internal.pageSize.getWidth() / 2, 
              doc.internal.pageSize.getHeight() - 10, { align: 'center' });
    }
    
    // Save the PDF
    const fileName = `${client.Client_Name.replace(/[^a-z0-9]/gi, '_')}_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
  };

  // Export all clients overview to PDF
  const exportAllToPDF = () => {
    if (!clientData || clientData.length === 0) return;
    
    // Create document
    const doc = new jsPDF();
    
    // Add title and header
    doc.setFontSize(18);
    doc.setTextColor(44, 62, 80); // Dark blue-gray
    doc.text('VIP Client Hours Dashboard Report', 14, 20);
    
    doc.setFontSize(10);
    doc.setTextColor(100, 100, 100); // Gray
    doc.text(`Generated on: ${new Date().toLocaleString()}`, 14, 28);
    
    // Add summary statistics
    doc.setFontSize(14);
    doc.setTextColor(41, 128, 185); // Blue
    doc.text('Dashboard Summary', 14, 38);
    
    const totalAllocated = clientData.reduce((sum, client) => sum + (client.Allocated_Hours || 0), 0);
    const totalUsed = clientData.reduce((sum, client) => sum + (client.Used_Hours || 0), 0);
    const lowHoursCount = clientData.filter(client => client.Low_Hours_Alert === 1).length;
    
    // Summary table
    autoTable(doc, {
      startY: 42,
      head: [['Metric', 'Value']],
      body: [
        ['Total Clients', clientData.length],
        ['Total Allocated Hours', totalAllocated.toFixed(1)],
        ['Total Used Hours', totalUsed.toFixed(1)],
        ['Clients with Low Hours', lowHoursCount]
      ],
      theme: 'grid',
      styles: { fontSize: 10, cellPadding: 3 },
      columnStyles: {
        0: { fontStyle: 'bold', cellWidth: 80 },
        1: { cellWidth: 'auto' }
      },
      headStyles: { fillColor: [41, 128, 185], textColor: 255 }
    });
    
    // Use our safe getter function with a fallback value and add more space
    const summaryEndY = getFinalY(doc, 100) + 10;
    
    // Clients with Low Hours
    const lowHoursClients = clientData.filter(client => client.Low_Hours_Alert === 1);
    
    if (lowHoursClients.length > 0) {
      doc.setFontSize(14);
      doc.setTextColor(192, 57, 43); // Red
      doc.text('Clients with Low Hours', 14, summaryEndY);
      
      // Prepare table for low hours clients
      const lowHoursColumns = [
        { header: 'Client Name', dataKey: 'name' },
        { header: 'Allocated', dataKey: 'allocated' },
        { header: 'Used', dataKey: 'used' },
        { header: 'Remaining', dataKey: 'remaining' },
        { header: 'Usage %', dataKey: 'usage' }
      ];
      
      const lowHoursRows = lowHoursClients.map(client => ({
        name: client.Client_Name,
        allocated: client.Allocated_Hours,
        used: client.Used_Hours.toFixed(1),
        remaining: client.Remaining_Hours.toFixed(1),
        usage: `${getUsagePercentage(client)}%`
      }));
      
      autoTable(doc, {
        startY: summaryEndY + 5,
        columns: lowHoursColumns,
        body: lowHoursRows,
        theme: 'striped',
        styles: { fontSize: 9, cellPadding: 2 },
        columnStyles: {
          name: { cellWidth: 'auto' },
          allocated: { cellWidth: 25, halign: 'right' },
          used: { cellWidth: 25, halign: 'right' },
          remaining: { cellWidth: 25, halign: 'right' },
          usage: { cellWidth: 25, halign: 'right' }
        },
        headStyles: { fillColor: [192, 57, 43], textColor: 255 }
      });
    }
    
    // Get the Y position after low hours section and add more space
    const lowHoursEndY = getFinalY(doc, summaryEndY + 100) + 15;
    
    // Upcoming Renewals section
    const approachingRenewal = getApproachingRenewal();
    
    if (approachingRenewal.length > 0) {
      doc.setFontSize(14);
      doc.setTextColor(241, 196, 15); // Yellow/Orange
      doc.text('Upcoming Renewals', 14, lowHoursEndY);
      
      // Prepare table for upcoming renewals
      const renewalColumns = [
        { header: 'Client Name', dataKey: 'name' },
        { header: 'Renewal Day', dataKey: 'renewal' },
        { header: 'Remaining Hours', dataKey: 'remaining' }
      ];
      
      const renewalRows = approachingRenewal.map(client => ({
        name: client.Client_Name,
        renewal: addOrdinalSuffix(client.Renewal_Day),
        remaining: client.Remaining_Hours.toFixed(1)
      }));
      
      autoTable(doc, {
        startY: lowHoursEndY + 5,
        columns: renewalColumns,
        body: renewalRows,
        theme: 'striped',
        styles: { fontSize: 9, cellPadding: 2 },
        columnStyles: {
          name: { cellWidth: 'auto' },
          renewal: { cellWidth: 40 },
          remaining: { cellWidth: 40, halign: 'right' }
        },
        headStyles: { fillColor: [241, 196, 15], textColor: 255 }
      });
    }
    
    // Add a page break before the All Clients Overview section
    doc.addPage();
    
    // All Clients Overview - reset position for new page
    doc.setFontSize(18);
    doc.setTextColor(44, 62, 80); // Dark blue-gray
    doc.text('All Clients Overview', 14, 20);
    
    // Prepare table columns for all clients
    const allClientsColumns = [
      { header: 'Client Name', dataKey: 'name' },
      { header: 'Allocated', dataKey: 'allocated' },
      { header: 'Used', dataKey: 'used' },
      { header: 'Remaining', dataKey: 'remaining' },
      { header: 'Usage %', dataKey: 'usage' },
      { header: 'Renewal Day', dataKey: 'renewal' },
      { header: 'Status', dataKey: 'status' }
    ];
    
    // Prepare data rows
    const allClientsRows = clientData.map(client => ({
      name: client.Client_Name,
      allocated: client.Allocated_Hours,
      used: client.Used_Hours.toFixed(1),
      remaining: client.Remaining_Hours.toFixed(1),
      usage: `${getUsagePercentage(client)}%`,
      renewal: addOrdinalSuffix(client.Renewal_Day) || 'N/A',
      status: client.Low_Hours_Alert === 1 ? 'Low Hours Alert' : 'OK'
    }));
    
    // Generate the all clients table with autotable
    autoTable(doc, {
      startY: 25,
      columns: allClientsColumns,
      body: allClientsRows,
      theme: 'striped',
      styles: { fontSize: 8, cellPadding: 2 },
      columnStyles: {
        name: { cellWidth: 'auto' },
        allocated: { cellWidth: 22, halign: 'right' },
        used: { cellWidth: 22, halign: 'right' },
        remaining: { cellWidth: 22, halign: 'right' },
        usage: { cellWidth: 20, halign: 'right' },
        renewal: { cellWidth: 25 },
        status: { cellWidth: 25 }
      },
      headStyles: { fillColor: [41, 128, 185], textColor: 255 },
      didDrawPage: (data) => {
        // Header on each page
        doc.setFontSize(8);
        doc.setTextColor(100, 100, 100);
        doc.text('VIP Client Hours Dashboard - Page ' + doc.internal.getNumberOfPages(), data.settings.margin.left, 10);
        
        // If it's not the first page of this section, add the heading again
        if (data.pageCount > 1) {
          doc.setFontSize(14);
          doc.setTextColor(41, 128, 185);
          doc.text('All Clients Overview (continued)', 14, 20);
        }
      }
    });
    
    // Add page numbers at the bottom
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(100, 100, 100);
      doc.text(`Page ${i} of ${pageCount}`, doc.internal.pageSize.getWidth() / 2, 
              doc.internal.pageSize.getHeight() - 10, { align: 'center' });
    }
    
    // Save the PDF
    const fileName = `Client_Hours_Dashboard_Report_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
  };

  
  // Get client usage percentage (optionally capped at 100%)
  const getUsagePercentage = (client) => {
    if (!client.Allocated_Hours) return 0;
    const percentage = Math.round((client.Used_Hours / client.Allocated_Hours) * 100);
    return capValues ? Math.min(percentage, 100) : percentage; // Cap at 100% if enabled
  };

  // Helper function to get remaining hours (optionally capped at 0)
  const getDisplayRemainingHours = (client) => {
    return capValues ? Math.max(0, client.Remaining_Hours) : client.Remaining_Hours;
  };

  // Helper function to get used hours (optionally capped at allocated hours)
  const getDisplayUsedHours = (client) => {
    return capValues ? Math.min(client.Used_Hours, client.Allocated_Hours) : client.Used_Hours;
  };
  
  // Parse date safely with multiple format support
  const parseDate = (dateString) => {
    if (!dateString || dateString === '0000-00-00 00:00:00' || dateString === 'Unknown') return null;
    
    try {
      // First check if it's a timestamp number
      if (typeof dateString === 'number') {
        const date = new Date(dateString);
        if (!isNaN(date.getTime())) {
          // Set time to noon to avoid timezone date shift issues
          date.setHours(12, 0, 0, 0);
          return date;
        }
      }
      
      // Try standard date parsing
      const date = new Date(dateString);
      if (!isNaN(date.getTime())) {
        // Set time to noon to avoid timezone date shift issues
        date.setHours(12, 0, 0, 0);
        return date;
      }
      
      // Try different formats
      // MM/DD/YYYY
      const usPattern = /(\d{1,2})\/(\d{1,2})\/(\d{4})/;
      const usMatch = String(dateString).match(usPattern);
      if (usMatch) {
        const [, month, day, year] = usMatch;
        // Create date at noon instead of midnight
        return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), 12, 0, 0);
      }
      
      // YYYY-MM-DD
      const isoPattern = /(\d{4})-(\d{1,2})-(\d{1,2})/;
      const isoMatch = String(dateString).match(isoPattern);
      if (isoMatch) {
        const [, year, month, day] = isoMatch;
        // Create date at noon instead of midnight
        return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), 12, 0, 0);
      }
      
      // MM-DD-YYYY
      const dashPattern = /(\d{1,2})-(\d{1,2})-(\d{4})/;
      const dashMatch = String(dateString).match(dashPattern);
      if (dashMatch) {
        const [, month, day, year] = dashMatch;
        // Create date at noon instead of midnight
        return new Date(parseInt(year), parseInt(month) - 1, parseInt(day), 12, 0, 0);
      }
      
      return null;
    } catch (e) {
      console.error("Error parsing date:", dateString, e);
      return null;
    }
  };
  
  // Format date string for display (date only) with timezone compensation
  const formatDate = (dateString, isETCDate = false) => {
    if (!dateString || dateString === '0000-00-00 00:00:00') return 'Not available';
    
    try {
      // Special handling for ETC dates to prevent timezone issues
      if (isETCDate) {
        // Direct string manipulation for YYYY-MM-DD format
        const matches = String(dateString).match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (matches) {
          const [, year, month, day] = matches;
          const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
          return `${monthNames[parseInt(month, 10) - 1]} ${parseInt(day, 10)}, ${year}`;
        }
      }
      
      // Standard date parsing for other cases
      const date = parseDate(dateString);
      if (!date) return 'Invalid date';
      
      return date.toLocaleDateString('en-US', { 
        year: 'numeric', 
        month: 'short', 
        day: 'numeric'
      });
    } catch (e) {
      console.error("Error formatting date:", dateString, e);
      return 'Date error';
    }
  };
  
  // Add ordinal suffix to a number (1st, 2nd, 3rd, etc.)
  const addOrdinalSuffix = (num) => {
    if (!num && num !== 0) return 'N/A';
    
    const j = num % 10;
    const k = num % 100;
    
    if (j === 1 && k !== 11) {
      return num + "st";
    }
    if (j === 2 && k !== 12) {
      return num + "nd";
    }
    if (j === 3 && k !== 13) {
      return num + "rd";
    }
    return num + "th";
  };
  
  // Check if client is a special case that can view all ticket groups
  const isSpecialCaseClient = (client) => {
    if (!client) return false;
    // ExampleClient Corp MAS can see both TAM and MAS tickets
    return client.Client_Name === "ExampleClient Corp" && client.Group === "MAS";
  };

  // Filter tickets based on selected client and sort by date (newest first)
  const getFilteredTickets = () => {
    if (!selectedClient || !ticketData || !ticketData.length) return [];

    // Map client Group to ticket Group: VIP -> VIP, MAS -> MAS, TAM -> TAM
    const ticketGroupForClient = selectedClient.Group;

    // First filter by client name and service type (Group)
    let filtered = ticketData.filter(ticket => {
      // Special case for Restoration Hardware - match by alternate company names
      if (selectedClient.Client_Name === "Restoration Hardware") {
        const companyMatch = ticket.Company === "Restoration Hardware" || ticket.Company === "RH";
        // VIP clients see both TAM and VIP tickets
        if (ticketGroupForClient === 'VIP') {
          return companyMatch && (ticket.Group === 'TAM' || ticket.Group === 'VIP');
        }
        return companyMatch && ticket.Group === ticketGroupForClient;
      }

      // Special case clients (like ExampleClient Corp MAS) - can toggle between groups
      if (isSpecialCaseClient(selectedClient)) {
        const companyMatch = ticket.Company === selectedClient.Client_Name;
        // Apply the ticketGroupFilter toggle
        if (ticketGroupFilter === 'all') {
          return companyMatch; // Show all tickets for this company
        } else {
          return companyMatch && ticket.Group === ticketGroupFilter;
        }
      }

      // Default case - match by Company name AND ticket Group
      // VIP clients get both TAM and VIP tickets (TAM counts as VIP)
      // MAS clients get MAS tickets
      const companyMatch = ticket.Company === selectedClient.Client_Name;
      let groupMatch;
      if (ticketGroupForClient === 'VIP') {
        // VIP clients see both TAM and VIP tickets
        groupMatch = ticket.Group === 'TAM' || ticket.Group === 'VIP';
      } else {
        groupMatch = ticket.Group === ticketGroupForClient;
      }

      return companyMatch && groupMatch;
    });
    
    // Add logging to check client filter
    console.log(`Found ${filtered.length} tickets for client ${selectedClient.Client_Name}`);
    
    // Get current date for time-based filtering
    const now = new Date();
    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(now.getDate() - 30);
    
    const sixtyDaysAgo = new Date(now);
    sixtyDaysAgo.setDate(now.getDate() - 60);
    
    const ninetyDaysAgo = new Date(now);
    ninetyDaysAgo.setDate(now.getDate() - 90);
    
    // Add more logging to debug status filtering
    console.log("Before filtering - all ticket statuses:");
    filtered.slice(0, 5).forEach(ticket => {
      console.log(`Ticket ${ticket.Ticket_id}: Status='${getTicketStatus(ticket)}', Updated=${ticket.Updated_at}`);
    });
    
    // First filter all tickets by date/status based on filter selection
    if (filterStatus === 'all') {
      // Show ALL non-closed tickets AND closed tickets from last 30 days
      filtered = filtered.filter(ticket => {
        const status = getTicketStatus(ticket).trim().toLowerCase();
        const updatedAt = getTicketUpdateDate(ticket);
        
        // For closed tickets, apply 30-day filter
        if (status === 'closed') {
          return updatedAt && updatedAt >= thirtyDaysAgo;
        }
        
        // For non-closed tickets, no date constraint
        return true;
      });
    } else if (filterStatus === 'closed') {
      // Closed tickets from last 30 days
      filtered = filtered.filter(ticket => {
        const status = getTicketStatus(ticket).trim().toLowerCase();
        const updatedAt = getTicketUpdateDate(ticket);
        
        // Only show closed tickets from the last 30 days
        const isMatch = status === 'closed' && updatedAt && updatedAt >= thirtyDaysAgo;
        
        // Debug log for some tickets
        if (ticket.Ticket_id && (parseInt(ticket.Ticket_id) < 10 || Math.random() < 0.1)) {
          console.log(`Ticket ${ticket.Ticket_id} closed filter check:`, {
            status: status,
            updatedAt: updatedAt ? updatedAt.toISOString() : null,
            thirtyDaysAgo: thirtyDaysAgo.toISOString(),
            isMatch: isMatch
          });
        }
        
        return isMatch;
      });
    } else if (filterStatus === 'closed-any-date') {
      // All closed tickets regardless of date
      filtered = filtered.filter(ticket => {
        const status = getTicketStatus(ticket).trim().toLowerCase();
        return status === 'closed';
      });
    } else if (filterStatus === 'in-progress') {
      // All non-closed tickets with no date constraint
      filtered = filtered.filter(ticket => {
        const status = getTicketStatus(ticket).trim().toLowerCase();
        
        // Show all tickets that are not closed, regardless of date
        const isMatch = status !== 'closed';
        
        // Debug log
        if (ticket.Ticket_id && (parseInt(ticket.Ticket_id) < 10 || Math.random() < 0.1)) {
          console.log(`Ticket ${ticket.Ticket_id} in-progress filter check:`, {
            status: status,
            isMatch: isMatch
          });
        }
        
        return isMatch;
      });
    } else if (filterStatus === 'created-30') {
      // All tickets created in the last 30 days
      filtered = filtered.filter(ticket => {
        const createdAt = parseDate(ticket.Created_at);
        return createdAt && createdAt >= thirtyDaysAgo;
      });
    } else if (filterStatus === 'created-60') {
      // All tickets created in the last 60 days
      filtered = filtered.filter(ticket => {
        const createdAt = parseDate(ticket.Created_at);
        return createdAt && createdAt >= sixtyDaysAgo;
      });
    } else if (filterStatus === 'created-90') {
      // All tickets created in the last 90 days
      filtered = filtered.filter(ticket => {
        const createdAt = parseDate(ticket.Created_at);
        return createdAt && createdAt >= ninetyDaysAgo;
      });
    }
    // If filterStatus is 'all', we keep all tickets
    
    console.log(`After status filter (${filterStatus}): ${filtered.length} tickets`);
    
    // Sort tickets by updated_at date (newest first)
    filtered.sort((a, b) => {
      // Try these date fields in order
      const dateFields = ['Updated_at', 'updated_at', 'Created_at', 'created_at', 'ETC Date', 'EST Start Date'];
      
      for (const field of dateFields) {
        const dateA = parseDate(a[field]);
        const dateB = parseDate(b[field]);
        
        if (dateA && dateB) {
          return dateB - dateA; // Sort newest first
        }
      }
      
      return 0; // If no valid dates found, keep original order
    });
    
    // Log the first few tickets after sorting for debugging
    if (filtered.length > 0) {
      console.log("First few tickets after sorting:");
      filtered.slice(0, 3).forEach(ticket => {
        console.log(`Ticket ${ticket.Ticket_id}:`, {
          status: getTicketStatus(ticket),
          updated: ticket.Updated_at,
          created: ticket.Created_at
        });
      });
    }
    
    // Return all matching tickets (no limit)
    return filtered;
  };

  // Prepare data for ticket hours by type (only in-progress tickets)
  const prepareTicketHoursByType = (client) => {
    if (!client || !ticketData || ticketData.length === 0) {
      return [];
    }

    // Map client Group to ticket Group: VIP -> VIP, MAS -> MAS, TAM -> TAM
    const ticketGroupForClient = client.Group;

    // Filter tickets for this client that are in-progress (not closed)
    let clientTickets = ticketData.filter(ticket => {
      const isNotClosed = getTicketStatus(ticket).trim().toLowerCase() !== 'closed';

      // Handle special case for Restoration Hardware
      if (client.Client_Name === "Restoration Hardware") {
        const companyMatch = ticket.Company === "Restoration Hardware" || ticket.Company === "RH";
        // VIP clients see both TAM and VIP tickets
        if (ticketGroupForClient === 'VIP') {
          return companyMatch && (ticket.Group === 'TAM' || ticket.Group === 'VIP') && isNotClosed;
        }
        return companyMatch && ticket.Group === ticketGroupForClient && isNotClosed;
      }

      // Special case clients - apply ticketGroupFilter toggle
      if (isSpecialCaseClient(client)) {
        const companyMatch = ticket.Company === client.Client_Name;
        if (ticketGroupFilter === 'all') {
          return companyMatch && isNotClosed;
        } else {
          return companyMatch && ticket.Group === ticketGroupFilter && isNotClosed;
        }
      }

      // Default: match by Company AND Group
      // VIP clients get both TAM and VIP tickets (TAM counts as VIP)
      // MAS clients get MAS tickets
      const companyMatch = ticket.Company === client.Client_Name;
      let groupMatch;
      if (ticketGroupForClient === 'VIP') {
        // VIP clients see both TAM and VIP tickets
        groupMatch = ticket.Group === 'TAM' || ticket.Group === 'VIP';
      } else {
        groupMatch = ticket.Group === ticketGroupForClient;
      }
      return companyMatch && groupMatch && isNotClosed;
    });
    
    // Group tickets by type and sum hours
    const hoursByType = {};
    clientTickets.forEach(ticket => {
      const type = ticket.Type || 'Unknown';
      const hours = parseFloat(ticket.Ticket_hours || 0);
      
      if (hoursByType[type]) {
        hoursByType[type] += hours;
      } else {
        hoursByType[type] = hours;
      }
    });
    
    // Convert to array format for pie chart
    const pieData = Object.entries(hoursByType)
      .map(([type, hours]) => ({
        name: type,
        value: hours
      }))
      .filter(item => item.value > 0) // Only show types with actual hours
      .sort((a, b) => b.value - a.value); // Sort by hours descending
    
    // If no data, return a placeholder
    if (pieData.length === 0) {
      return [{ name: 'No ticket hours recorded', value: 0 }];
    }
    
    return pieData;
  };
  
  // Prepare data for the monthly trends chart
  const prepareMonthlyTrendsData = (monthsLimit = monthsToShow) => {
    if (!selectedClient || !monthlyData || !monthlyData.length) {
      // If no monthly data, use current client data to create a single data point
      if (selectedClient) {
        return [{
          month: 'Current',
          allocated: selectedClient.Allocated_Hours,
          used: getDisplayUsedHours(selectedClient),
          remaining: getDisplayRemainingHours(selectedClient),
          rollover: selectedClient.Rollover_Hours
        }];
      }
      return [];
    }
    
    return monthlyData
      .filter(data => data.Client_id === selectedClient.Client_id)
      .map(data => {
        // Get base values
        const allocated = Number(data.Allocated_Hours || 0);
        const used = Number(data.Used_Hours || 0);
        const remaining = Number(data.Remaining_Hours || 0);
        
        // Apply capping if enabled
        const displayUsed = capValues ? Math.min(used, allocated) : used;
        const displayRemaining = capValues ? Math.max(0, remaining) : remaining;
        
        // Create a readable month name for display
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthName = monthNames[Number(data.Month) - 1];
        
        return {
          monthNum: Number(data.Month),
          year: Number(data.Year),
          month: `${monthName} ${data.Year}`,
          yearMonth: `${data.Year}-${String(data.Month).padStart(2, '0')}`, // For sorting
          allocated: allocated,
          used: displayUsed,
          remaining: displayRemaining,
          rollover: Number(data.Rollover_Hours || 0)
        };
      })
      // Sort by date (newest first)
      .sort((a, b) => {
        if (a.year !== b.year) return b.year - a.year;
        return b.monthNum - a.monthNum;
      })
      // Take only the specified number of most recent months (or all if monthsLimit is 0)
      .slice(0, monthsLimit === 0 ? undefined : monthsLimit)
      // Reverse to display oldest to newest (left to right on chart)
      .reverse();
    };

  // Pie chart label renderer that places labels outside with connecting lines
  const renderCustomizedPieLabel = ({ cx, cy, midAngle, innerRadius, outerRadius, percent, index, name, value }) => {
    // Place the label further outside the pie
    const RADIAN = Math.PI / 180;
    const radius = outerRadius * 1.3;
    const x = cx + radius * Math.cos(-midAngle * RADIAN);
    const y = cy + radius * Math.sin(-midAngle * RADIAN);
    
    // Adjust text anchor based on which side of the pie
    const textAnchor = (x > cx) ? 'start' : 'end';
    
    // Check if this is the overuse slice
    const isOveruse = name === 'Overuse';
    
    // Don't show label for zero values or placeholder
    if (value === 0 || name === 'No ticket hours recorded') {
      return null;
    }
    
    return (
      <>
        <text 
          x={x} 
          y={y} 
          fill={isOveruse ? '#FF5252' : '#333'}
          textAnchor={textAnchor}
          dominantBaseline="central"
          fontSize="12"
          fontWeight={isOveruse ? 'bold' : 'normal'}
        >
          {isOveruse 
            ? `${name}: ${(percent * 100).toFixed(0)}%` 
            : `${name}: ${(percent * 100).toFixed(0)}%`}
        </text>
      </>
    );
  };

  // Prepare data for the overall hours allocation chart
  const prepareOverallHoursData = () => {
    return clientData.map(client => ({
      name: client.Client_Name,
      allocated: client.Allocated_Hours || 0,
      used: getDisplayUsedHours(client) || 0,  // CHANGED
      remaining: getDisplayRemainingHours(client) || 0  // CHANGED
    }));
  };
  
  // Prepare data for clients approaching renewal
  const getApproachingRenewal = () => {
    if (!clientData.length) return [];
    
    const today = new Date();
    const currentDay = today.getDate();
    
    // Get clients whose renewal is within the next 7 days
    return clientData
      .filter(client => client.Renewal_Day !== null)
      .filter(client => {
        // Calculate days until renewal
        let daysUntilRenewal = client.Renewal_Day - currentDay;
        if (daysUntilRenewal < 0) {
          // If renewal day has passed in this month, calculate for next month
          const lastDayOfMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
          daysUntilRenewal = lastDayOfMonth - currentDay + client.Renewal_Day;
        }
        return daysUntilRenewal > 0 && daysUntilRenewal <= 7;
      })
      .sort((a, b) => {
        // Sort by the closest renewal day
        let aDays = a.Renewal_Day - currentDay;
        let bDays = b.Renewal_Day - currentDay;
        
        if (aDays < 0) aDays += new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
        if (bDays < 0) bDays += new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate();
        
        return aDays - bDays;
      });
  };
  
  // Filter clients based on search term
  const getFilteredClients = () => {
    if (!searchTerm.trim()) return clientData;
    
    const term = searchTerm.toLowerCase().trim();
    return clientData.filter(client => 
      client.Client_Name.toLowerCase().includes(term) || 
      client.Client_id.toLowerCase().includes(term)
    );
  };
  
  // Check if we have any valid client data to show
  const hasValidClientData = clientData && clientData.length > 0;
  
  // Render the client detail panel
  const renderClientDetails = (client) => {
    if (!client) return null;
    
    return (
      <div id={`client-details-${client.Client_id}`} className="col-span-full bg-gray-50 rounded-lg shadow p-4 mb-4">
        <div className="flex justify-between items-center mb-4">
          <h3 className="text-lg font-semibold text-gray-700">
            {client.Client_Name} Details
          </h3>
          <div className="flex items-center space-x-4">
            <div className="text-sm text-gray-500">
              Last updated: {formatDate(client.Last_Updated)}
            </div>
            <button 
              onClick={() => exportClientToPDF(client)}
              className="flex items-center px-3 py-1.5 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
            >
              <svg className="w-4 h-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0l-4 4m4-4v12" />
              </svg>
              Export PDF
            </button>
          </div>
        </div>  
        
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {/* Client Summary Card */}
          <div className="border rounded-lg p-4 bg-white">
            <h4 className="text-md font-semibold text-gray-700 mb-3">Summary</h4>

            {/* Service Type Badge */}
            {client.Group && (
              <div className="mb-3 flex flex-wrap gap-2 items-center">
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold ${
                    client.Group === 'VIP'
                      ? 'bg-purple-100 text-purple-800 border border-purple-300'
                      : client.Group === 'MAS'
                      ? 'bg-blue-100 text-blue-800 border border-blue-300'
                      : 'bg-gray-100 text-gray-800 border border-gray-300'
                  }`}
                >
                  {client.Group}
                </span>
                {client.isPartOfGroup && (
                  <span className="text-xs text-gray-500">
                    (Entry {client.positionInGroup + 1} of {client.groupSize} for this client)
                  </span>
                )}
              </div>
            )}

            {/* Client ID for disambiguation */}
            {client.isPartOfGroup && (
              <div className="mb-3 p-2 bg-gray-50 rounded text-xs text-gray-600">
                <span className="font-medium">Client ID:</span> {client.Client_id}
              </div>
            )}

            <div className="space-y-3">
              {/* Team Lead - only show if it exists */}
              {client.Team_Lead && (
                <div>
                  <div className="text-sm text-gray-500">Team Lead</div>
                  <div className="font-medium">{client.Team_Lead}</div>
                </div>
              )}

              <div>
                <div className="text-sm text-gray-500">Previous Month's Rollover</div>
                <div className="font-medium">{client.Rollover_Hours} hours</div>
              </div>

              <div>
                <div className="text-sm text-gray-500">Monthly Allocation</div>
                <div className="font-medium">{client.Allocated_Hours} hours</div>
              </div>

              <div>
                <div className="text-sm text-gray-500">Renewal Day</div>
                <div className="font-medium">{addOrdinalSuffix(client.Renewal_Day) || 'Not set'}</div>
              </div>

              <div>
                <div className="text-sm text-gray-500">Current Status</div>
                <div className={`inline-block px-2 py-1 rounded text-xs ${
                  client.Low_Hours_Alert === 1
                    ? 'bg-red-100 text-red-800'
                    : 'bg-green-100 text-green-800'
                }`}>
                  {client.Low_Hours_Alert === 1 ? 'Low Hours Alert' : 'Hours OK'}
                </div>
              </div>
            </div>
          </div>
          
          {/* Hours Distribution - Compact list view */}
          <div className="border rounded-lg p-4 bg-white">
            <div className="flex justify-between items-center mb-3">
              <h4 className="text-md font-semibold text-gray-700">Open Ticket Hours by Type</h4>
              {/* Show which ticket group is being displayed for special case clients */}
              {isSpecialCaseClient(client) && (
                <span className={`text-xs px-2 py-1 rounded ${
                  ticketGroupFilter === 'all' ? 'bg-gray-200 text-gray-700' :
                  ticketGroupFilter === 'TAM' ? 'bg-purple-100 text-purple-700' :
                  'bg-blue-100 text-blue-700'
                }`}>
                  {ticketGroupFilter === 'all' ? 'All Tickets' :
                   ticketGroupFilter === 'TAM' ? 'VIP/TAM Only' : 'MAS Only'}
                </span>
              )}
            </div>
            {/* Compact horizontal bar list - scales better with many types */}
            {(() => {
              const data = prepareTicketHoursByType(client);
              const totalHours = data.reduce((sum, item) => sum + (item.value || 0), 0);
              const hasData = data.length > 0 && data[0].name !== 'No ticket hours recorded';

              if (!hasData) {
                return (
                  <div className="flex items-center justify-center text-gray-400 text-sm py-8">
                    No open ticket hours recorded
                  </div>
                );
              }

              return (
                <div className="space-y-1.5">
                  {data.slice(0, 10).map((item, index) => {
                    const percentage = totalHours > 0 ? (item.value / totalHours) * 100 : 0;
                    return (
                      <div key={`bar-${index}-${ticketGroupFilter}`} className="flex items-center gap-2">
                        <div className="w-24 text-xs text-gray-600 truncate" title={item.name}>
                          {item.name}
                        </div>
                        <div className="flex-1 h-5 bg-gray-100 rounded overflow-hidden">
                          <div
                            className="h-full rounded transition-all duration-300"
                            style={{
                              width: `${percentage}%`,
                              backgroundColor: COLORS[index % COLORS.length]
                            }}
                          />
                        </div>
                        <div className="w-16 text-xs text-right font-medium">
                          {item.value.toFixed(1)}h
                        </div>
                      </div>
                    );
                  })}
                  {data.length > 10 && (
                    <div className="text-xs text-gray-400 text-center pt-1">
                      +{data.length - 10} more types
                    </div>
                  )}
                  <div className="pt-2 border-t mt-2 flex justify-between text-sm font-semibold">
                    <span>Total:</span>
                    <span>{totalHours.toFixed(1)} hours</span>
                  </div>
                </div>
              );
            })()}
          </div>
          
          {/* Monthly Trends - Conditionally render based on data availability */}
          <div className="border rounded-lg p-4 bg-white">
            <div className="flex justify-between items-center mb-3">
              <h4 className="text-md font-semibold text-gray-700">Recent Months Usage</h4>
              {monthlyData && monthlyData.length > 0 && (
                <select 
                  value={monthsToShow} 
                  onChange={(e) => setMonthsToShow(parseInt(e.target.value))}
                  className="border rounded px-2 py-1 text-sm"
                >
                  <option value={3}>Last 3 months</option>
                  <option value={6}>Last 6 months</option>
                  <option value={12}>Last 12 months</option>
                  <option value={24}>Last 24 months</option>
                  <option value={0}>All months</option>
                </select>
              )}
            </div>
            {monthlyData && monthlyData.length > 0 ? (
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={prepareMonthlyTrendsData()}
                    margin={{ top: 5, right: 20, left: 10, bottom: 30 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis 
                      dataKey="month" 
                      angle={-45} 
                      textAnchor="end" 
                      height={60} 
                      interval={0}
                      tick={{ fontSize: 10 }}
                    />
                    <YAxis />
                    <Tooltip formatter={(value) => `${value.toFixed(1)} hours`} />
                    <Legend wrapperStyle={{ bottom: -10 }} />
                    <Bar dataKey="used" fill="#8884d8" name="Used Hours" />
                    <Bar dataKey="remaining" fill="#82ca9d" name="Remaining Hours" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-48 flex items-center justify-center bg-gray-50 rounded">
                <p className="text-gray-500">Monthly trend data not available</p>
              </div>
            )}
          </div>
        </div>
        
        {/* Recent Tickets - Only show if we have ticket data */}
        {ticketData && ticketData.length > 0 ? (
          <div className="mt-6">
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-md font-semibold text-gray-700">Most Recent Tickets</h4>
              <div className="flex items-center gap-4">
                {/* Ticket Group Toggle - Only show for special case clients */}
                {isSpecialCaseClient(client) && (
                  <div className="flex items-center">
                    <label className="mr-2 text-sm text-gray-600">Show:</label>
                    <div className="flex rounded-md shadow-sm">
                      <button
                        onClick={() => setTicketGroupFilter('all')}
                        className={`px-3 py-1 text-xs font-medium rounded-l-md border ${
                          ticketGroupFilter === 'all'
                            ? 'bg-gray-700 text-white border-gray-700'
                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'
                        }`}
                      >
                        All
                      </button>
                      <button
                        onClick={() => setTicketGroupFilter('TAM')}
                        className={`px-3 py-1 text-xs font-medium border-t border-b ${
                          ticketGroupFilter === 'TAM'
                            ? 'bg-purple-600 text-white border-purple-600'
                            : 'bg-white text-purple-700 border-gray-300 hover:bg-purple-50'
                        }`}
                      >
                        VIP/TAM
                      </button>
                      <button
                        onClick={() => setTicketGroupFilter('MAS')}
                        className={`px-3 py-1 text-xs font-medium rounded-r-md border ${
                          ticketGroupFilter === 'MAS'
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-blue-700 border-gray-300 hover:bg-blue-50'
                        }`}
                      >
                        MAS
                      </button>
                    </div>
                  </div>
                )}
                <div className="flex items-center">
                  <label className="mr-2 text-sm text-gray-600">Filter:</label>
                  <select
                    value={filterStatus}
                    onChange={(e) => setFilterStatus(e.target.value)}
                    className="border rounded px-2 py-1 text-sm"
                  >
                    <option value="all">All Open + Closed (30 days)</option>
                    <option value="created-30">Created in Last 30 Days</option>
                    <option value="created-60">Created in Last 60 Days</option>
                    <option value="created-90">Created in Last 90 Days</option>
                    <option value="in-progress">Currently Opened</option>
                    <option value="closed">Closed (30 days)</option>
                    <option value="closed-any-date">Closed (Any Date)</option>
                  </select>
                </div>
              </div>
            </div>
            
            {getFilteredTickets().length > 0 ? (
              <div className="overflow-x-auto">
                <div className="max-h-96 overflow-y-auto">
                  <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50 sticky top-0 z-10">
                    <tr>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Ticket ID</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Subject</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Type</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Created On</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Created By</th>
                      <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">ETC Date</th>
                      {showTicketHours && (
                        <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Ticket Hours</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {getFilteredTickets().map(ticket => (
                      <tr key={ticket.Ticket_id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-900">
                          <a 
                            href={`https://YOUR_FRESHDESK_DOMAIN.freshdesk.com/a/tickets/${ticket.Ticket_id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-blue-600 hover:text-blue-800 hover:underline"
                          >
                            {ticket.Ticket_id}
                          </a>
                        </td>
                        <td className="px-3 py-2 text-xs text-gray-900 max-w-xs">
                          <div className="truncate" title={ticket.Subject || ''}>
                            {ticket.Subject || '(No Subject)'}
                          </div>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-center">
                          <span className={`inline-block px-2 py-0.5 rounded text-xs ${
                            getTicketStatus(ticket).trim().toLowerCase() === 'closed' ? 'bg-green-100 text-green-800' :
                            getTicketStatus(ticket).toLowerCase().includes('open') ? 'bg-blue-100 text-blue-800' :
                            getTicketStatus(ticket).toLowerCase().includes('progress') ? 'bg-yellow-100 text-yellow-800' :
                            'bg-gray-100 text-gray-800'
                          }`}>
                            {getTicketStatus(ticket)}
                          </span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-900">{ticket.Type}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-900">{formatDate(ticket.Created_at)}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-900">{ticket.contact_name}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-900">{formatDate(ticket['ETC Date'], true)}</td>
                        {showTicketHours && (
                          <td className="px-3 py-2 whitespace-nowrap text-xs text-gray-900">{ticket.Ticket_hours ? ticket.Ticket_hours.toFixed(1) : '0.0'}</td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <p className="text-gray-500 italic text-sm">No tickets found for this client with the current filters.</p>
            )}
          </div>
        ) : (
          <div className="mt-6 p-4 bg-gray-50 rounded text-center">
            <p className="text-gray-500 text-sm">Ticket data is not available at this time.</p>
          </div>
        )}
      </div>
    );
  };
  
  return (
    <>
    {loading && <div className="flex items-center justify-center h-screen">Loading dashboard data...</div>}
    {error && <div className="bg-red-100 p-4 rounded text-red-700">{error}</div>}
    
    {!loading && !error && hasValidClientData && (
    <div id="dashboard-container" className="min-h-screen bg-gray-100">
      <nav className="bg-blue-600 text-white px-6 py-4 shadow-md">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">VIP Client Hours Dashboard</h1>
          <div className="flex items-center space-x-4">
            <button 
              onClick={() => setCapValues(!capValues)}
              className={`relative px-4 py-2 text-sm rounded-md flex items-center transition-colors ${
                capValues 
                  ? 'bg-green-500 text-white hover:bg-green-600' 
                  : 'bg-red-500 text-white hover:bg-red-600'
              }`}
            >
              <span className="mr-2">
                {capValues ? (
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                  </svg>
                ) : (
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                    <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                  </svg>
                )}
              </span>
              Client Mode
              <div className="hidden group-hover:block absolute bottom-full left-0 w-64 bg-gray-800 text-white text-xs p-2 rounded mb-2 z-10">
                When enabled, shows remaining hours as 0 (not negative), caps used hours to allocation, limits usage percentage to 100%, and hides summary sections.
              </div>
            </button>
            <button 
              onClick={exportAllToPDF} 
              className="px-3 py-1 flex items-center bg-white text-blue-600 rounded border border-white"
            >
            <svg className="w-4 h-4 mr-1" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0l-4 4m4-4v12" />
            </svg>
            Export PDF
          </button>
            <button 
              onClick={() => setViewMode('grid')} 
              className={`px-3 py-1 rounded ${viewMode === 'grid' ? 'bg-white text-blue-600' : 'text-white border border-white'}`}
            >
              Grid View
            </button>
            <button 
              onClick={() => setShowTicketHours(!showTicketHours)} 
              className={`px-3 py-1 rounded ${showTicketHours ? 'bg-white text-blue-600' : 'text-white border border-white'}`}
            >
              Chart View
            </button>
          </div>
        </div>
      </nav>
      
      <div className="container mx-auto px-4 py-6">
        {/* Summary Cards - Hide when client mode is enabled */}
        {!capValues && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-6 mb-8">
            <div className="bg-white rounded-lg shadow-md p-6">
              <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Total Clients</div>
              <div className="text-3xl font-bold">{clientData.length}</div>
              <div className="mt-2 text-gray-500 text-sm">Active client contracts</div>
            </div>

            <div className="bg-white rounded-lg shadow-md p-6">
              <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Low Hours Alert</div>
              <div className="text-3xl font-bold text-red-600">
                {clientData.filter(client => client.Low_Hours_Alert === 1).length}
              </div>
              <div className="mt-2 text-gray-500 text-sm">Clients running low on hours</div>
            </div>

            <div className="bg-white rounded-lg shadow-md p-6">
              <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Total Allocated</div>
              <div className="text-3xl font-bold text-blue-600">
                {clientData.reduce((sum, client) => sum + (client.Allocated_Hours || 0), 0)}
              </div>
              <div className="mt-2 text-gray-500 text-sm">Total monthly hours</div>
            </div>

            <div className="bg-white rounded-lg shadow-md p-6">
              <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Hours Used</div>
              <div className="text-3xl font-bold text-green-600">
                {clientData.reduce((sum, client) => sum + (client.Used_Hours || 0), 0).toFixed(1)}
              </div>
              <div className="mt-2 text-gray-500 text-sm">Current billing period</div>
            </div>

            <div className="bg-white rounded-lg shadow-md p-6">
              <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Total Open Tickets</div>
              <div className="text-3xl font-bold text-purple-600">
                {clientData.reduce((sum, client) => sum + (client.openTicketCount || 0), 0)}
              </div>
              <div className="mt-2 text-gray-500 text-sm">Across all clients</div>
            </div>

            <div className="bg-white rounded-lg shadow-md p-6">
              <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Est. Hours Remaining</div>
              <div className="text-3xl font-bold text-orange-600">
                {clientData.reduce((sum, client) => sum + (client.estimatedHoursRemaining || 0), 0).toFixed(1)}
              </div>
              <div className="mt-2 text-gray-500 text-sm">On open tickets</div>
            </div>
          </div>
        )}
        
        {/* Clients with Low Hours - Hide when client mode is enabled */}
        {!capValues && (
          <div className="bg-white rounded-lg shadow-md p-6 mb-8">
            <h2 className="text-xl font-bold text-gray-800 mb-4">Clients with Low Hours</h2>
            
            {clientData.filter(client => client.Low_Hours_Alert === 1).length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {clientData
                  .filter(client => client.Low_Hours_Alert === 1)
                  .map(client => (
                    <div key={client.Client_id} className="border border-red-200 rounded-lg p-4 bg-red-50">
                      <div className="font-semibold text-lg">{client.Client_Name}</div>
                      <div className="mt-2 grid grid-cols-2 gap-2">
                        <div>
                          <div className="text-xs text-gray-500">Allocated</div>
                          <div className="font-medium">{client.Allocated_Hours}</div>
                        </div>
                        <div>
                          <div className="text-xs text-gray-500">Remaining</div>
                          <div className="font-bold text-red-600">{getDisplayRemainingHours(client).toFixed(1)}</div>
                        </div>
                        <div>
                          <div className="text-xs text-gray-500">Used</div>
                          <div className="font-medium">{getDisplayUsedHours(client).toFixed(1)}</div>
                        </div>
                        <div>
                          <div className="text-xs text-gray-500">Usage</div>
                          <div className="font-medium">{getUsagePercentage(client)}%</div>
                        </div>
                      </div>
                      <div className="mt-3">
                        <button
                          onClick={() => handleClientSelect(client)}
                          className="w-full px-3 py-1 text-sm bg-red-600 text-white rounded hover:bg-red-700"
                        >
                          View Details
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            ) : (
              <p className="text-gray-500 italic">No clients currently have low hours.</p>
            )}
          </div>
        )}

        {/* Upcoming Renewals - Hide when client mode is enabled */}
        {!capValues && (
          <div className="bg-white rounded-lg shadow-md p-6 mb-8">
            <h2 className="text-xl font-bold text-gray-800 mb-4">Upcoming Renewals</h2>
            
            {getApproachingRenewal().length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {getApproachingRenewal().map(client => (
                  <div key={client.Client_id} className="border rounded-lg p-4 bg-yellow-50">
                    <div className="font-semibold text-lg">{client.Client_Name}</div>
                    <div className="text-sm text-gray-600">Renews on the {addOrdinalSuffix(client.Renewal_Day)}</div>
                    <div className="mt-2 flex justify-between items-center">
                      <div>
                        <div className="text-xs text-gray-500">Hours remaining</div>
                        <div className="font-bold text-lg">{getDisplayRemainingHours(client).toFixed(1)}</div>
                      </div>
                      <button 
                        onClick={() => handleClientSelect(client)}
                        className="px-3 py-1 text-sm bg-blue-600 text-white rounded hover:bg-blue-700"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-gray-500 italic">No clients approaching renewal in the next 7 days.</p>
            )}
          </div>
        )}
        
        {/* Main Content - Either Grid or Chart View */}
        {viewMode === 'grid' ? (
          <div className="bg-white rounded-lg shadow-md p-6 mb-8">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-6">
              <h2 className="text-xl font-bold text-gray-800 mb-2 md:mb-0">Client Hours Overview</h2>
              
              {/* Search input */}
              <div className="w-full md:w-auto">
                <div className="relative">
                  <input
                    type="text"
                    placeholder="Search clients..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="w-full md:w-64 pl-10 pr-4 py-2 border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <div className="absolute left-3 top-2.5">
                    <svg className="h-5 w-5 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                    </svg>
                  </div>
                  {searchTerm && (
                    <button 
                      onClick={() => setSearchTerm('')}
                      className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-600"
                    >
                      <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  )}
                </div>
              </div>
            </div>
            
            <div className="overflow-hidden rounded-lg border border-gray-200">
              {/* Condensed client list with expand/collapse */}
              <div className="overflow-auto max-h-[70vh]">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50 sticky top-0 z-10 shadow-sm">
                    <tr>
                      <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider w-1/4">Client</th>
                      <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Hours</th>
                      <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Base Usage</th>
                      <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Open Tickets</th>
                      {!capValues && (
                        <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">EST Hrs Remaining</th>
                      )}
                      <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Renewal</th>
                      <th className="px-6 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                  {getFilteredClients().map((client) => (
                    <React.Fragment key={client.Client_id}>
                      <tr
                        className={`
                          ${client.Low_Hours_Alert === 1 ? 'bg-red-50' : 'hover:bg-gray-50'}
                          ${expandedClients[client.Client_id] ? 'border-b-0' : ''}
                          ${client.isPartOfGroup ? 'border-l-4' : ''}
                          ${client.isPartOfGroup && client.Group === 'VIP' ? 'border-l-purple-400' : ''}
                          ${client.isPartOfGroup && client.Group === 'MAS' ? 'border-l-blue-400' : ''}
                          ${client.isPartOfGroup && !client.isLastInGroup ? 'border-b-0' : ''}
                        `}
                      >
                        <td className="px-6 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            {/* Show grouping indicator for related entries */}
                            {client.isPartOfGroup && (
                              <span className="text-gray-400 text-xs mr-1" title={`${client.positionInGroup + 1} of ${client.groupSize} entries for ${client.Client_Name}`}>
                                {client.isFirstInGroup ? '┌' : client.isLastInGroup ? '└' : '├'}
                              </span>
                            )}
                            <span className="font-medium text-gray-900">{client.Client_Name}</span>
                            {/* Service type badge */}
                            {client.Group && (
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${
                                  client.Group === 'VIP'
                                    ? 'bg-purple-100 text-purple-800'
                                    : client.Group === 'MAS'
                                    ? 'bg-blue-100 text-blue-800'
                                    : 'bg-gray-100 text-gray-800'
                                }`}
                              >
                                {client.Group}
                              </span>
                            )}
                            {/* Show group count indicator */}
                            {client.isPartOfGroup && client.isFirstInGroup && (
                              <span className="text-xs text-gray-400 ml-1">
                                ({client.groupSize} entries)
                              </span>
                            )}
                          </div>
                          {/* Show Client ID for disambiguation when part of a group */}
                          {client.isPartOfGroup && (
                            <div className="text-xs text-gray-400 mt-0.5 ml-4">
                              ID: {client.Client_id}
                            </div>
                          )}
                        </td>
                        <td className="px-6 py-3 whitespace-nowrap">
                          <div className="flex flex-col items-center">
                          <div className="text-sm">
                            <span className="font-medium">{getDisplayUsedHours(client).toFixed(1)}</span>
                            <span className="text-gray-500"> / {client.Allocated_Hours}</span>
                          </div>
                          <div className="text-xs text-gray-600">
                            <span className={client.Remaining_Hours < 5 ? 'text-red-600 font-semibold' : ''}>
                              {getDisplayRemainingHours(client).toFixed(1)} remaining
                            </span>
                          </div>
                          </div>
                        </td>
                        <td className="px-6 py-3 whitespace-nowrap">
                          <div className="flex items-center justify-center">
                            <div className="w-full max-w-xs bg-gray-200 rounded-full h-2">
                              <div
                                className={`h-2 rounded-full ${
                                  getUsagePercentage(client) > 90 ? 'bg-red-600' :
                                  getUsagePercentage(client) > 75 ? 'bg-yellow-500' : 'bg-green-500'
                                }`}
                                style={{ width: `${Math.min(getUsagePercentage(client), 100)}%` }}
                              ></div>
                            </div>
                          </div>
                          <div className="text-xs text-center mt-1">{getUsagePercentage(client)}%</div>
                        </td>
                        <td className="px-6 py-3 whitespace-nowrap text-center">
                          <div className="flex flex-col items-center">
                            <span className={`text-lg font-semibold ${
                              client.openTicketCount > 10 ? 'text-red-600' :
                              client.openTicketCount > 5 ? 'text-yellow-600' : 'text-gray-900'
                            }`}>
                              {client.openTicketCount || 0}
                            </span>
                            <span className="text-xs text-gray-500">tickets</span>
                          </div>
                        </td>
                        {!capValues && (
                          <td className="px-6 py-3 whitespace-nowrap text-center">
                            <div className="flex flex-col items-center">
                              <span className={`text-lg font-semibold ${
                                client.estimatedHoursRemaining > 50 ? 'text-red-600' :
                                client.estimatedHoursRemaining > 20 ? 'text-yellow-600' : 'text-green-600'
                              }`}>
                                {(client.estimatedHoursRemaining || 0).toFixed(1)}
                              </span>
                              <span className="text-xs text-gray-500">hrs remaining</span>
                            </div>
                          </td>
                        )}
                        <td className="px-6 py-3 whitespace-nowrap text-center">
                          <div className="text-sm">{addOrdinalSuffix(client.Renewal_Day) || 'N/A'}</div>
                          <div className="text-xs text-gray-500">
                            {client.Rollover_Hours > 0 ? `${client.Rollover_Hours} hour(s) of rollover` : 'No rollover'}
                          </div>
                        </td>
                        <td className="px-6 py-3 whitespace-nowrap text-right">
                          <button 
                            onClick={() => handleClientSelect(client)}
                            className={`px-3 py-1 text-sm rounded ${
                              expandedClients[client.Client_id]
                                ? 'bg-gray-600 text-white'
                                : 'bg-gray-200 hover:bg-gray-300 text-gray-800'
                            }`}
                          >
                            {expandedClients[client.Client_id] ? 'Hide' : 'Details'}
                          </button>
                        </td>
                      </tr>
                      
                      {/* Expanded client details row */}
                      {expandedClients[client.Client_id] && (
                        <tr className={client.Low_Hours_Alert === 1 ? 'bg-red-50' : ''}>
                          <td colSpan={capValues ? 6 : 7} className="p-0">
                            {renderClientDetails(client)}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                  </tbody>
                </table>
              </div>
              
              {/* No results message */}
              {getFilteredClients().length === 0 && (
                <div className="p-6 text-center">
                  <p className="text-gray-500">No clients found matching "{searchTerm}"</p>
                  <button 
                    onClick={() => setSearchTerm('')}
                    className="mt-2 text-blue-600 hover:text-blue-800 text-sm"
                  >
                    Clear search
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          // Chart View
          <div className="bg-white rounded-lg shadow-md p-6 mb-8">
            <h2 className="text-xl font-bold text-gray-800 mb-4">Hours Allocation Overview</h2>
            
            <div className="h-96">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={prepareOverallHoursData()}
                  margin={{ top: 20, right: 30, left: 20, bottom: 70 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis 
                    dataKey="name" 
                    angle={-45} 
                    textAnchor="end" 
                    height={70}
                    interval={0}
                  />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="allocated" name="Allocated Hours" fill="#8884d8" />
                  <Bar dataKey="used" name="Used Hours" fill="#82ca9d" />
                  <Bar dataKey="remaining" name="Remaining Hours" fill="#ffc658" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
        
        <footer className="text-center text-gray-500 text-sm pt-4 pb-8">
          <p>Last refreshed: {new Date().toLocaleString()}</p>
          <p>Version: 2.4</p>
        </footer>
      </div>
    </div>
    )}
    
    {!loading && !error && !hasValidClientData && (
      <div className="flex flex-col items-center justify-center h-screen bg-gray-100">
        <div className="bg-white p-8 rounded-lg shadow-md max-w-md w-full">
          <h2 className="text-2xl font-bold text-gray-800 mb-4">No Client Data Found</h2>
          <p className="text-gray-600 mb-6">
            The dashboard couldn't retrieve any client data from the SQL view. This could be due to:
          </p>
          <ul className="list-disc list-inside text-gray-600 mb-6 space-y-2">
            <li>The SQL view <code>vw_Client_Hours_Dashboard</code> is empty</li>
            <li>There's a connection issue with the database</li>
            <li>The view name in the server code doesn't match the actual view name</li>
          </ul>
          <button
            onClick={fetchData}
            className="w-full bg-blue-600 text-white py-2 px-4 rounded hover:bg-blue-700 transition-colors"
          >
            Retry Loading Data
          </button>
        </div>
      </div>
    )}
    </>
  );
};

export default ClientHoursDashboard;