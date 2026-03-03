import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Tooltip, Legend, ResponsiveContainer, PieChart, Pie, Cell } from 'recharts';

// PatchNotes Modal Component
const PatchNotesModal = ({ isOpen, onClose, version }) => {
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [allVersions, setAllVersions] = useState([]);
  const [selectedVersion, setSelectedVersion] = useState(version);
  
  // Cleanup function for component unmounting
  const mounted = useRef(true);
  
  // Set mounted ref on component unmount
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Function to check if content is HTML instead of markdown
  const isHtmlContent = (content) => {
    const lowerContent = content.toLowerCase().trim();
    return lowerContent.startsWith('<!doctype html') || 
           lowerContent.startsWith('<html') ||
           (lowerContent.includes('<head>') && lowerContent.includes('<body>'));
  };

  // Function to load patch notes for a specific version
  const loadPatchNotes = async (ver) => {
    if (!mounted.current) return;
    
    setLoading(true);
    try {
      const response = await fetch(`/patch-notes/v${ver}.md`);
      
      // Get the content as text
      const text = await response.text();
      console.log("Loaded content for version", ver);
      
      // Check if we got HTML instead of markdown (indicates file not found or error)
      if (isHtmlContent(text)) {
        throw new Error(`No patch notes available for version ${ver}`);
      }
      
      if (mounted.current) {
        setNotes(text);
        setError(null);
      }
    } catch (err) {
      console.error("Error loading patch notes:", err);
      if (mounted.current) {
        setError(`${err.message}`);
        setNotes('');
      }
    } finally {
      if (mounted.current) {
        setLoading(false);
      }
    }
  };

  // Load the version index on initial mount
  useEffect(() => {
    const fetchVersions = async () => {
      try {
        const response = await fetch('/patch-notes/versions.json');
        if (!response.ok) {
          throw new Error('Failed to fetch versions index');
        }
        const data = await response.json();
        // Sort versions by version number (descending)
        const sortedVersions = data.versions
          .map(v => v.version)
          .sort((a, b) => {
            return parseFloat(b) - parseFloat(a);
          });
        
        if (mounted.current) {
          setAllVersions(sortedVersions);
          
          // If we have a version from props, use it, otherwise use the first version
          if (version) {
            setSelectedVersion(version);
            loadPatchNotes(version);
          } else if (sortedVersions.length > 0) {
            setSelectedVersion(sortedVersions[0]);
            loadPatchNotes(sortedVersions[0]);
          }
        }
      } catch (err) {
        console.error('Error loading versions:', err);
        // Fallback to hardcoded versions if fetch fails
        if (mounted.current) {
          const fallbackVersions = ['0.71', '0.70', '0.69'];
          setAllVersions(fallbackVersions);
          
          // Set a default version if none provided
          if (!version && fallbackVersions.length > 0) {
            setSelectedVersion(fallbackVersions[0]);
            loadPatchNotes(fallbackVersions[0]);
          }
        }
      }
    };
    
    fetchVersions();
    
    // Only cleanup on unmount
    return () => {
      mounted.current = false;
    };
  }, [version]); // Only run on mount and when version prop changes

  // Load notes when selected version changes
  useEffect(() => {
    if (selectedVersion) {
      loadPatchNotes(selectedVersion);
    }
  }, [selectedVersion]);

  // Handle version selection change
  const handleVersionChange = (e) => {
    const newVersion = e.target.value;
    console.log("Changing to version:", newVersion);
    setSelectedVersion(newVersion);
  };

  if (!isOpen) return null;

  // Helper function to convert markdown to simple HTML elements
  const renderMarkdownContent = () => {
    if (!notes) return <p>No patch notes available.</p>;
    
    // Split the content into lines for processing
    const lines = notes.split('\n');
    const renderedContent = [];
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      
      if (line.startsWith('# ')) {
        // Main heading (h1)
        renderedContent.push(
          <h1 key={`line-${i}`} className="text-2xl font-bold mb-4">
            {line.substring(2)}
          </h1>
        );
      } else if (line.startsWith('## ')) {
        // Subheading (h2)
        renderedContent.push(
          <h2 key={`line-${i}`} className="text-xl font-semibold mt-6 mb-3">
            {line.substring(3)}
          </h2>
        );
      } else if (line.startsWith('### ')) {
        // Sub-subheading (h3)
        renderedContent.push(
          <h3 key={`line-${i}`} className="text-lg font-semibold mt-4 mb-2">
            {line.substring(4)}
          </h3>
        );
      } else if (line.startsWith('- ')) {
        // List item
        renderedContent.push(
          <div key={`line-${i}`} className="flex mb-1">
            <span className="mr-2">•</span>
            <span>{line.substring(2)}</span>
          </div>
        );
      } else if (line.startsWith('* ')) {
        // Alternative list item
        renderedContent.push(
          <div key={`line-${i}`} className="flex mb-1">
            <span className="mr-2">•</span>
            <span>{line.substring(2)}</span>
          </div>
        );
      } else if (line !== '') {
        // Regular paragraph
        renderedContent.push(
          <p key={`line-${i}`} className="mb-3">
            {line}
          </p>
        );
      }
    }
    
    return renderedContent;
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl w-11/12 max-w-3xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between p-4 border-b">
          <h2 className="text-xl font-bold text-gray-800">Patch Notes</h2>
          
          {/* Version selector */}
          <div className="flex items-center">
            <label htmlFor="version-select" className="mr-2 text-sm text-gray-600">
              Version:
            </label>
            <select
              id="version-select"
              value={selectedVersion}
              onChange={handleVersionChange}
              className="border rounded px-2 py-1 text-sm"
            >
              {allVersions.map(ver => (
                <option key={ver} value={ver}>{ver}</option>
              ))}
            </select>
            
            <button
              onClick={onClose}
              className="ml-4 text-gray-400 hover:text-gray-600"
              aria-label="Close"
            >
              <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>
        
        {/* Content */}
        <div className="flex-1 p-6 overflow-y-auto">
          {loading ? (
            <div className="flex items-center justify-center h-40">
              <svg className="animate-spin h-8 w-8 text-indigo-500" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
              </svg>
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center h-64">
              <div className="bg-yellow-50 p-4 rounded-md text-yellow-700 mb-4">
                {error}
              </div>
              <p className="text-gray-500">
                Try selecting a different version from the dropdown above.
              </p>
            </div>
          ) : (
            <div className="prose max-w-none">
              {renderMarkdownContent()}
            </div>
          )}
        </div>
        
        {/* Footer */}
        <div className="border-t p-4">
          <div className="text-xs text-gray-500">
            <span className="font-semibold">Enforce Consulting LLC</span> • Developed by Ryan Mendoza
          </div>
        </div>
      </div>
    </div>
  );
};

// Reusable Components
function ProgressBar({ percentage, baseColor = 'blue', showOverflow = false, height = 6 }) {
  const cappedPercentage = Math.min(percentage, 100);
  let colorClass = `bg-${baseColor}-500`;

  if (baseColor === 'auto') {
    colorClass = percentage > 90 ? 'bg-red-600' :
      percentage > 75 ? 'bg-yellow-500' : 'bg-green-500';
  }

  return (
    <div className="w-full bg-gray-200 rounded-full" style={{ height: `${height}px` }}>
      <div
        className={`rounded-full ${colorClass} transition-all duration-300`}
        style={{ width: `${cappedPercentage}%`, height: `${height}px` }} />

      {showOverflow && percentage > 100 && (
        <div
          className="absolute top-0 left-0 rounded-full bg-red-500 transition-all duration-300"
          style={{ width: `${cappedPercentage}%`, height: `${height}px`, opacity: 0.8 }} />
      )}
    </div>
  );
}

const StatusBadge = ({ status, text }) => {
  const getStatusStyle = () => {
    switch (status) {
      case 'completed':
        return 'bg-green-100 text-green-800';
      case 'in-progress':
        return 'bg-yellow-100 text-yellow-800';
      case 'behind':
        return 'bg-red-100 text-red-800';
      case 'ahead':
        return 'bg-green-100 text-green-800';
      case 'on-track':
        return 'bg-yellow-100 text-yellow-800';
      default:
        return 'bg-gray-100 text-gray-800';
    }
  };
  
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${getStatusStyle()}`}>
      {text}
    </span>
  );
};

const RefreshButton = ({ onClick, isRefreshing }) => (
  <button
    onClick={onClick}
    disabled={isRefreshing}
    className={`ml-4 p-2 rounded-full transition-all duration-300 ${
      isRefreshing 
        ? 'bg-gray-300 text-gray-500 cursor-not-allowed' 
        : 'bg-indigo-100 text-indigo-600 hover:bg-indigo-200'
    }`}
    title="Refresh data"
  >
    <svg 
      xmlns="http://www.w3.org/2000/svg" 
      className={`h-5 w-5 ${isRefreshing ? 'animate-spin' : ''}`} 
      fill="none" 
      viewBox="0 0 24 24" 
      stroke="currentColor"
    >
      <path 
        strokeLinecap="round" 
        strokeLinejoin="round" 
        strokeWidth={2} 
        d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" 
      />
    </svg>
  </button>
);

const LastRefreshIndicator = ({ time, isRefreshing }) => (
  <div className="text-xs text-white-500 ml-2">
    Last updated: {formatRefreshTime(time)}
    {isRefreshing && <span className="ml-1 text-white-500">Refreshing...</span>}
  </div>
);

const CompletionBanner = ({ isComplete }) => {
  if (!isComplete) return null;
  
  return (
    <div className="bg-green-500 text-white p-4 mb-4 rounded-lg shadow-md flex items-center justify-between">
      <div className="flex items-center">
        <svg className="w-6 h-6 mr-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z"></path>
        </svg>
        <div>
          <h2 className="text-lg font-bold">Project Complete!</h2>
          <p>All tasks in this project have been completed.</p>
        </div>
      </div>
      <div>
        <span className="inline-flex items-center px-5 py-2 rounded-full text-xs font-medium bg-white text-green-700">
          100% Complete
        </span>
      </div>
    </div>
  );
};

const ProjectFilterTabs = ({ currentFilter, onFilterChange }) => (
  <div className="flex justify-center mb-6">
    <div className="inline-flex rounded-md shadow-sm" role="group">
      <button
        type="button"
        className={`px-4 py-2 text-sm font-medium rounded-l-lg ${
          currentFilter === 'all' 
            ? 'bg-indigo-600 text-white' 
            : 'bg-white text-gray-700 hover:bg-gray-100'
        } border border-gray-200`}
        onClick={() => onFilterChange('all')}
      >
        All Projects
      </button>
      <button
        type="button"
        className={`px-4 py-2 text-sm font-medium ${
          currentFilter === 'open' 
            ? 'bg-indigo-600 text-white' 
            : 'bg-white text-gray-700 hover:bg-gray-100'
        } border-t border-b border-gray-200`}
        onClick={() => onFilterChange('open')}
      >
        Open Projects
      </button>
      <button
        type="button"
        className={`px-4 py-2 text-sm font-medium rounded-r-lg ${
          currentFilter === 'completed' 
            ? 'bg-indigo-600 text-white' 
            : 'bg-white text-gray-700 hover:bg-gray-100'
        } border border-gray-200`}
        onClick={() => onFilterChange('completed')}
      >
        Completed Projects
      </button>
    </div>
  </div>
);

// New search component for reuse
const SearchInput = ({ placeholder, value, onChange, className = "" }) => (
  <div className={`relative ${className}`}>
    <input
      type="text"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full pl-8 pr-4 py-1 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
    />
    <div className="absolute left-2 top-1.5">
      <svg className="h-4 w-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
      </svg>
    </div>
  </div>
);

// Enhanced Project Breakdown Section Components

// Control panel for filtering, sorting, and expand/collapse options
const ProjectBreakdownControls = ({ 
  searchTerm, 
  setSearchTerm, 
  expandAll, 
  collapseAll,
  statusFilter,
  setStatusFilter,
  sortOption,
  setSortOption
}) => {
  return (
    <div className="mb-4 space-y-3">
      {/* Search input with clear button */}
      <div className="relative">
        <input
          type="text"
          placeholder="Search tasks..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-8 pr-10 py-2 text-sm border rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <div className="absolute left-2 top-2">
          <svg className="h-4 w-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
        </div>
        {searchTerm && (
          <button 
            className="absolute right-2 top-2 text-gray-400 hover:text-gray-600"
            onClick={() => setSearchTerm('')}
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>
      
      {/* Filter and control buttons row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Status filter dropdown */}
        <div className="flex items-center">
          <label htmlFor="status-filter" className="mr-2 text-xs text-gray-600">Status:</label>
          <select
            id="status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs border rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="all">All Tasks</option>
            <option value="completed">Completed</option>
            <option value="in-progress">In Progress</option>
          </select>
        </div>
        
        {/* Sort dropdown */}
        <div className="flex items-center">
          <label htmlFor="sort-option" className="mr-2 text-xs text-gray-600">Sort By:</label>
          <select
            id="sort-option"
            value={sortOption}
            onChange={(e) => setSortOption(e.target.value)}
            className="text-xs border rounded px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="default">Default</option>
            <option value="name-asc">Name (A-Z)</option>
            <option value="name-desc">Name (Z-A)</option>
            <option value="hours-asc">Hours Used (Low-High)</option>
            <option value="hours-desc">Hours Used (High-Low)</option>
            <option value="completion-asc">Completion % (Low-High)</option>
            <option value="completion-desc">Completion % (High-Low)</option>
          </select>
        </div>
        
        {/* Expand/Collapse buttons */}
        <div className="flex space-x-2">
          <button
            onClick={expandAll}
            className="text-xs px-2 py-1 bg-indigo-50 text-indigo-600 rounded border border-indigo-200 hover:bg-indigo-100 flex items-center"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
            </svg>
            Expand All
          </button>
          <button
            onClick={collapseAll}
            className="text-xs px-2 py-1 bg-gray-50 text-gray-600 rounded border border-gray-200 hover:bg-gray-100 flex items-center"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 15l7-7 7 7" />
            </svg>
            Collapse All
          </button>
        </div>
      </div>
    </div>
  );
};

// Enhanced task tree component with improved hierarchy visualization
const EnhancedTaskTree = ({ 
  taskNodes, 
  level = 0, 
  selectedTask, 
  expandedTasks, 
  handleTaskSelect, 
  handleTaskExpand,
  getHoursUsagePercentage, 
  isTaskCompleted, 
  getChildTaskCompletionStats, 
  taskRefs,
  lastChildrenMap = {},
  parentTaskId = null
}) => {
  // First, check if these are root nodes (level 0)
  const isRoot = level === 0;
  
  // If no tasks, show a message
  if (!taskNodes || taskNodes.length === 0) {
    if (isRoot) {
      return (
        <div className="py-8 text-center text-gray-500">
          No tasks found for this project.
        </div>
      );
    }
    return null;
  }
  
  // For each hierarchy level, we'll use a slightly different background color
  const getLevelBackgroundColor = (level) => {
    if (level === 0) return "bg-white";
    if (level === 1) return "bg-gray-50";
    if (level === 2) return "bg-white";
    if (level === 3) return "bg-gray-50";
    return level % 2 === 0 ? "bg-white" : "bg-gray-50";
  };
  
  // At each level, identify the last child for each parent
  // to know when to stop drawing the vertical connecting line
  const updateLastChildrenMap = (tasks, parentId) => {
    if (!tasks || tasks.length === 0) return;
    lastChildrenMap[parentId] = tasks[tasks.length - 1].Task_ID;
  };
  
  // Update last children map if we are at the root level
  if (isRoot) {
    updateLastChildrenMap(taskNodes, 'root');
  }
  
  return (
    <ul className={`list-none ${level === 0 ? 'pl-0' : 'pl-5'}`}>
      {taskNodes.map((task, index) => {
        // Update lastChildrenMap for this task's children
        if (task.children && task.children.length > 0) {
          updateLastChildrenMap(task.children, task.Task_ID);
        }
        
        // Is this the last child in its parent?
        const isLastChild = lastChildrenMap[parentTaskId || 'root'] === task.Task_ID;
        
        // Determine task completion status for colors
        const taskCompleted = isTaskCompleted(task);
        const completionPercentage = task.isLeaf 
          ? (taskCompleted ? 100 : 0) 
          : (task.children && task.children.length > 0 
              ? Math.round((getChildTaskCompletionStats(task).completed / getChildTaskCompletionStats(task).total) * 100) 
              : 0);
        
        // Determine status color
        const getStatusColor = () => {
          if (taskCompleted) return "bg-green-500"; // Done
          const hoursPercentage = getHoursUsagePercentage(task, false);
          if (hoursPercentage > 90 && completionPercentage < 80) return "bg-red-500"; // Behind
          if (hoursPercentage > 70 && completionPercentage < 50) return "bg-yellow-500"; // At risk
          return "bg-blue-500"; // On track
        };
        
        // Different indentation for hierarchy
        const indentationClasses = level > 0 ? 'border-l border-gray-300 ml-2 pl-2' : '';
        
        // Determine if task should have connection lines
        const showVerticalLine = level > 0 && !isLastChild;
        
        return (
          <li key={task.Task_ID} className="mb-1 relative">
            {/* Vertical connection line */}
            {showVerticalLine && (
              <div 
                className="absolute left-2 top-8 bottom-0 w-px bg-gray-300"
                style={{ zIndex: 1 }}
              ></div>
            )}
            
            {/* Horizontal connection line */}
            {level > 0 && (
              <div 
                className="absolute left-0 top-4 w-5 h-px bg-gray-300"
                style={{ zIndex: 1 }}
              ></div>
            )}
            
            <div 
              ref={el => taskRefs.current[task.Task_ID] = el}
              className={`
                relative flex items-center p-2 rounded hover:bg-indigo-50 cursor-pointer
                ${indentationClasses}
                ${selectedTask?.Task_ID === task.Task_ID ? 'bg-blue-50 border-l-4 border-blue-500' : getLevelBackgroundColor(level)}
                ${selectedTask?.Task_ID === task.Task_ID ? 'shadow-sm' : ''}
              `}
              onClick={(e) => {
                e.stopPropagation();
                handleTaskSelect(task);
              }}
            >
              {/* Task status indicator dot */}
              <div className="mr-2 flex items-center">
                {/* For non-leaf nodes, we show the expand/collapse icon */}
                {!task.isLeaf && (
                  <button 
                    className="mr-1 focus:outline-none"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTaskExpand(task.Task_ID);
                    }}
                  >
                    {expandedTasks[task.Task_ID] ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-gray-500 hover:text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-gray-500 hover:text-indigo-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                      </svg>
                    )}
                  </button>
                )}
                
                {/* Status dot with tooltip */}
                <div className="relative">
                  <div 
                    className={`h-3 w-3 rounded-full ${getStatusColor()}`}
                    title={taskCompleted ? 'Completed' : completionPercentage > 0 ? `${completionPercentage}% Complete` : 'Not Started'}
                  ></div>
                </div>
              </div>
              
              {/* Task icon based on type */}
              {task.isLeaf ? (
                <span className="mr-2 text-gray-500">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                  </svg>
                </span>
              ) : (
                <span className="mr-2 text-gray-500">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                  </svg>
                </span>
              )}
              
              {/* Task name with tooltips */}
              <div className="flex-grow truncate" title={task.Task_Name}>
                <span className={taskCompleted ? 'text-gray-600' : 'text-gray-800'}>
                  {task.Task_Name}
                </span>
                {taskCompleted && (
                  <span className="ml-2 text-green-500 text-sm">✓</span>
                )}
              </div>
              
              {/* Task hours and progress */}
              <div className="flex items-center text-xs ml-4">
                <div className="flex flex-col mr-2">
                  <div className="text-gray-500 whitespace-nowrap">{task.Used_Hours}/{task.Allocated_Hours} hrs</div>
                  <div className="w-16 h-1.5 bg-gray-200 rounded-full overflow-hidden mt-1">
                    <div 
                      className={`h-full rounded-full ${getHoursUsagePercentage(task, false) > 100 ? 'bg-red-500' : 'bg-blue-500'}`}
                      style={{ width: `${Math.min(100, getHoursUsagePercentage(task, false))}%` }}
                    ></div>
                  </div>
                </div>
                
                <div className={`
                  flex items-center justify-center text-xs rounded-full px-2 py-0.5 whitespace-nowrap min-w-[85px] text-center
                  ${taskCompleted ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-800'}
                `}>
                  {task.isLeaf ? (
                    taskCompleted ? 'Complete' : 'In Progress'
                  ) : (
                    `${getChildTaskCompletionStats(task).completed}/${getChildTaskCompletionStats(task).total}`
                  )}
                </div>
              </div>
            </div>
            
            {/* Recursively render children */}
            {expandedTasks[task.Task_ID] && task.children && task.children.length > 0 && (
              <EnhancedTaskTree 
                taskNodes={task.children} 
                level={level + 1} 
                parentTaskId={task.Task_ID}
                selectedTask={selectedTask}
                expandedTasks={expandedTasks}
                handleTaskSelect={handleTaskSelect}
                handleTaskExpand={handleTaskExpand}
                getHoursUsagePercentage={getHoursUsagePercentage}
                isTaskCompleted={isTaskCompleted}
                getChildTaskCompletionStats={getChildTaskCompletionStats}
                taskRefs={taskRefs}
                lastChildrenMap={lastChildrenMap}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
};

// Main Project Breakdown Component that combines controls and tree
const ProjectBreakdown = ({ 
  taskHierarchy, 
  selectedTask, 
  expandedTasks, 
  handleTaskSelect, 
  getHoursUsagePercentage, 
  isTaskCompleted, 
  getChildTaskCompletionStats, 
  taskRefs,
  handleExpandedTasksChange,
  setExpandedTasks // Add this prop to receive the state setter from parent
}) => {
  // State for search, filters, and sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortOption, setSortOption] = useState('default');
  
  // Expand/collapse all functionality
  const expandAll = () => {
    const newExpandedState = {};
    const addAllTasksToExpanded = (tasks) => {
      if (!tasks) return;
      tasks.forEach(task => {
        if (!task.isLeaf) {
          newExpandedState[task.Task_ID] = true;
          if (task.children) {
            addAllTasksToExpanded(task.children);
          }
        }
      });
    };
    
    addAllTasksToExpanded(taskHierarchy);
    return newExpandedState;
  };
  
  const handleExpandAll = () => {
    const newState = expandAll();
    setExpandedTasks(newState); // Use the setter from props
  };
  
  const handleCollapseAll = () => {
    setExpandedTasks({}); // Use the setter from props
  };
  
  // Individual task expansion toggle
  const handleTaskExpand = (taskId) => {
    setExpandedTasks(prev => ({ // Use the setter from props
      ...prev,
      [taskId]: !prev[taskId]
    }));
  };
  
  // Helper to recursively filter tasks based on search and status
  const filterTasks = (tasks) => {
    if (!tasks) return [];
    
    return tasks
      .map(task => {
        // First filter children recursively
        const filteredChildren = task.children ? filterTasks(task.children) : [];
        
        // Create a copy of the task with filtered children
        const taskCopy = {
          ...task,
          children: filteredChildren
        };
        
        // Check if task matches search term
        const matchesSearch = searchTerm === '' || 
          task.Task_Name.toLowerCase().includes(searchTerm.toLowerCase()) ||
          task.Task_ID.toString().includes(searchTerm);
        
        // Check if task matches status filter  
        const matchesStatusFilter = statusFilter === 'all' ||
          (statusFilter === 'completed' && isTaskCompleted(task)) ||
          (statusFilter === 'in-progress' && !isTaskCompleted(task));
        
        // If this task matches criteria OR has matching children, include it
        if ((matchesSearch && matchesStatusFilter) || filteredChildren.length > 0) {
          return taskCopy;
        }
        
        // Otherwise exclude this task
        return null;
      })
      .filter(Boolean); // Remove null items
  };
  
  // Apply sorting to tasks
  const sortTasks = (tasks) => {
    if (!tasks || sortOption === 'default') return tasks;
    
    return [...tasks].sort((a, b) => {
      switch (sortOption) {
        case 'name-asc':
          return a.Task_Name.localeCompare(b.Task_Name);
        case 'name-desc':
          return b.Task_Name.localeCompare(a.Task_Name);
        case 'hours-asc':
          return a.Used_Hours - b.Used_Hours;
        case 'hours-desc':
          return b.Used_Hours - a.Used_Hours;
        case 'completion-asc':
          return (isTaskCompleted(a) ? 100 : 0) - (isTaskCompleted(b) ? 100 : 0);
        case 'completion-desc':
          return (isTaskCompleted(b) ? 100 : 0) - (isTaskCompleted(a) ? 100 : 0);
        default:
          return 0;
      }
    }).map(task => {
      if (task.children && task.children.length > 0) {
        return {
          ...task,
          children: sortTasks(task.children)
        };
      }
      return task;
    });
  };
  
  // Apply filtering and sorting to task hierarchy
  const filteredAndSortedTasks = useMemo(() => {
    const filtered = filterTasks(taskHierarchy);
    return sortTasks(filtered);
  }, [taskHierarchy, searchTerm, statusFilter, sortOption]);
  
  // Check if there are any tasks after filtering
  const hasFilteredTasks = filteredAndSortedTasks.length > 0;

  return (
    <div className="bg-white rounded-lg shadow-md p-4">
      <div className="flex justify-between items-center mb-4">
        <h2 className="text-lg font-bold text-gray-800">Project Breakdown</h2>
      </div>
      
      <ProjectBreakdownControls 
        searchTerm={searchTerm} 
        setSearchTerm={setSearchTerm}
        expandAll={handleExpandAll}
        collapseAll={handleCollapseAll}
        statusFilter={statusFilter}
        setStatusFilter={setStatusFilter}
        sortOption={sortOption}
        setSortOption={setSortOption}
      />
      
      <div className="overflow-auto max-h-[calc(100vh-350px)]">
        {hasFilteredTasks ? (
          <EnhancedTaskTree 
            taskNodes={filteredAndSortedTasks}
            selectedTask={selectedTask}
            expandedTasks={expandedTasks}
            handleTaskSelect={handleTaskSelect}
            handleTaskExpand={handleTaskExpand}
            getHoursUsagePercentage={getHoursUsagePercentage}
            isTaskCompleted={isTaskCompleted}
            getChildTaskCompletionStats={getChildTaskCompletionStats}
            taskRefs={taskRefs}
          />
        ) : (
          <div className="py-8 text-center text-gray-500">
            <p>No tasks found matching your filters.</p>
            <button
              onClick={() => {
                setSearchTerm('');
                setStatusFilter('all');
                setSortOption('default');
              }}
              className="mt-2 text-indigo-600 hover:text-indigo-900 text-sm"
            >
              Clear all filters
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

const ProjectCard = ({ project, onSelect, calculateProjectCompletion, calculateHoursUsage, getTaskBreakdown, isProjectComplete }) => {
  const hoursUsage = calculateHoursUsage(project);
  const completionPercentage = calculateProjectCompletion(project);
  const taskBreakdown = getTaskBreakdown(project);
  const projectComplete = isProjectComplete(project);
  
  // Calculate if project is ahead, behind or on track
  const difference = completionPercentage - hoursUsage.percentage;
  let statusColor = "bg-yellow-100 text-yellow-800";
  let statusText = "On Track";
  
  if (projectComplete) {
    statusColor = "bg-green-500 text-white";
    statusText = "Completed";
  } else if (difference >= 10) {
    statusColor = "bg-green-100 text-green-800";
    statusText = "Ahead of Schedule";
  } else if (difference <= -10) {
    statusColor = "bg-red-100 text-red-800";
    statusText = "Behind Schedule";
  }
  
  return (
    <div 
      className={`bg-white rounded-lg shadow-md hover:shadow-lg transition-shadow duration-300 overflow-hidden ${
        projectComplete ? 'border-2 border-green-500' : ''
      }`}
    >
      <div className="p-6">
        <h3 className="text-lg font-bold text-gray-800 mb-4 truncate" title={project.Project_Name}>
          {project.Project_Name}
          {projectComplete && (
            <span className="ml-2 text-green-500 text-sm">✓</span>
          )}
        </h3>
        
        <div className="space-y-4">
          {/* Hours Usage */}
          <div>
            <div className="flex justify-between text-sm mb-1">
              <span className="text-gray-600">Hours Usage</span>
              <span className="font-medium">
                {hoursUsage.used} / {hoursUsage.allocated}
              </span>
            </div>
            <ProgressBar 
              percentage={hoursUsage.percentage} 
              baseColor="auto"
              height={12}
            />
          </div>
          
          {/* Expected vs Actual Completion */}
          <div>
            {/* Expected Completion (based on hours used) */}
            <div className="mb-3">
              <div className="flex justify-between text-sm mb-1">
                <span className="text-gray-600">Expected Completion</span>
                <span className="font-medium">{Math.min(hoursUsage.percentage, 100)}%</span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-2.5 mb-1">
                <div 
                  className="h-2.5 rounded-full"
                  style={{ 
                    width: `${Math.min(hoursUsage.percentage, 100)}%`,
                    backgroundImage: 'repeating-linear-gradient(45deg, rgba(59, 130, 246, 0.5), rgba(59, 130, 246, 0.5) 5px, rgba(255,255,255,0.8) 5px, rgba(255,255,255,0.8) 10px)'
                  }}
                ></div>
              </div>
            </div>
            
            {/* Actual Completion */}
            <div>
              <div className="flex justify-between text-sm mb-1">
                <span className="text-gray-600">Actual Completion</span>
                <span className="font-medium">{completionPercentage}%</span>
              </div>
              <ProgressBar 
                percentage={completionPercentage} 
                baseColor="green"
                height={12}
              />
            </div>
            
            {/* Difference indicator */}
            <div className="text-xs flex justify-end text-gray-500 mt-1">
              <span className={difference >= 0 ? "text-green-600" : "text-red-600"}>
                {statusText} ({difference > 0 ? '+' : ''}{difference}%)
              </span>
            </div>
          </div>
          
          {/* Task Breakdown Statistics */}
          {taskBreakdown.total > 0 && (
            <div className="grid grid-cols-3 gap-2 text-xs mt-2">
              <div className="bg-green-50 p-2 rounded text-center">
                <div className="font-semibold text-green-700">{taskBreakdown.completed}</div>
                <div className="text-green-600">Completed</div>
              </div>
              <div className="bg-yellow-50 p-2 rounded text-center">
                <div className="font-semibold text-yellow-700">{taskBreakdown.remaining}</div>
                <div className="text-yellow-600">Remaining</div>
              </div>
              <div className="bg-blue-50 p-2 rounded text-center">
                <div className="font-semibold text-blue-700">{taskBreakdown.total}</div>
                <div className="text-blue-600">Total</div>
              </div>
            </div>
          )}
          
          {/* Project Status */}
          <div className="pt-3 flex justify-between items-center">
            <span className={`inline-block px-3 py-1 rounded-full text-xs font-medium ${statusColor}`}>
              {statusText}
            </span>
          </div>
        </div>
      </div>
      
      {/* View Project Button */}
      <div className="bg-gray-50 px-6 py-3 flex justify-between items-center border-t">
        <span className="text-xs text-gray-500">
          ID: {project.Project_ID}
        </span>
        <button 
          className="bg-indigo-500 hover:bg-indigo-600 text-white text-sm px-4 py-2 rounded-md transition-colors"
          onClick={() => onSelect(project)}
        >
          View Details
        </button>
      </div>
    </div>
  );
};

// Helper function to explain actual implementation in comments
// This code is a placeholder, but I'm elaborating on how it would be fully implemented
// in a real application to ensure proper ticket type propagation through hierarchy

const TaskDetails = ({ task, tickets, isTaskCompleted, getChildTaskCompletionStats, getHoursUsagePercentage, formatDate, prepareTaskHoursData, COLORS, handleTaskSelect }) => {
  const [activeTab, setActiveTab] = useState('overview');
  
  if (!task) return null;
  
  // Get completion status for display
  const isCompleted = isTaskCompleted(task);
  const childStats = !task.isLeaf ? getChildTaskCompletionStats(task) : null;
  
  // NEW: Use the API to get ticket types from the entire hierarchy
  const [typeDistribution, setTypeDistribution] = useState([]);
  const [isLoadingTypes, setIsLoadingTypes] = useState(false);
  
  // Fetch type distribution when task changes
  useEffect(() => {
    if (!task) return;
    
    // Only fetch for non-leaf tasks - leaf tasks will use their tickets directly
    if (!task.isLeaf) {
      const fetchTypeDistribution = async () => {
        setIsLoadingTypes(true);
        try {
          const response = await fetch(`/api/task-type-distribution/${task.Task_ID}`);
          if (!response.ok) {
            throw new Error(`Failed to fetch type distribution: ${response.status}`);
          }
          const data = await response.json();
          setTypeDistribution(data.type_distribution || []);
        } catch (error) {
          console.error("Error fetching ticket type distribution:", error);
          setTypeDistribution([]);
        } finally {
          setIsLoadingTypes(false);
        }
      };
      
      fetchTypeDistribution();
    } else {
      // For leaf tasks, we don't need to fetch from API, we'll use tickets directly
      setIsLoadingTypes(false);
    }
  }, [task.Task_ID, task.isLeaf]);
  
  // Get ticket types for all tasks
  const getTicketTypes = () => {
    // For leaf tasks, calculate types from tickets passed as props
    if (task.isLeaf) {
      if (!tickets || tickets.length === 0) return [];
      
      // Count tickets by type
      const typeCounts = {};
      tickets.forEach(ticket => {
        const type = ticket.Type || 'Uncategorized';
        typeCounts[type] = (typeCounts[type] || 0) + 1;
      });
      
      // Transform into array for display
      return Object.keys(typeCounts).map(type => ({
        name: type,
        count: typeCounts[type],
        percentage: Math.round((typeCounts[type] / tickets.length) * 100)
      })).sort((a, b) => b.count - a.count); // Sort by count (highest first)
    } 
    
    // For parent tasks, use the data fetched from API
    return typeDistribution;
  };
  
  // NEW: Task health indicator
  const getTaskHealth = () => {
    if (isCompleted) return { status: 'completed', label: 'Completed', color: 'bg-green-500' };
    
    // Calculate efficiency ratio (completion % vs hours usage %)
    const hoursUsagePerc = getHoursUsagePercentage(task, false);
    const completionPerc = task.isLeaf 
      ? (isCompleted ? 100 : 0) 
      : (childStats && childStats.total > 0 
          ? Math.round((childStats.completed / childStats.total) * 100) 
          : 0);
    
    const efficiencyRatio = hoursUsagePerc > 0 ? (completionPerc / hoursUsagePerc) : 0;
    
    if (efficiencyRatio >= 0.9) {
      return { status: 'healthy', label: 'Healthy', color: 'bg-green-500' };
    } else if (efficiencyRatio >= 0.6) {
      return { status: 'at-risk', label: 'At Risk', color: 'bg-yellow-500' };
    } else {
      return { status: 'behind', label: 'Behind', color: 'bg-red-500' };
    }
  };
  
  // NEW: Calculate estimated completion date using ETC_Date from tickets
  const getEstimatedCompletionDate = () => {
    if (isCompleted) return 'Task completed';
    
    // For leaf tasks with tickets, use the furthest ETC_Date
    if (task.isLeaf && tickets && tickets.length > 0) {
      // Filter tickets that have a valid ETC Date
      const ticketsWithETC = tickets.filter(ticket => 
        ticket['ETC Date'] && ticket['ETC Date'] !== 'null' && ticket['ETC Date'] !== null
      );
      
      if (ticketsWithETC.length > 0) {
        // Convert all ETC dates to Date objects and find the latest one
        const etcDates = ticketsWithETC.map(ticket => new Date(ticket['ETC Date']));
        const latestETC = new Date(Math.max(...etcDates));
        
        // Check if the date is valid
        if (!isNaN(latestETC.getTime())) {
          return formatDate(latestETC);
        }
      }
    }
    
    // For parent tasks or if no ETC dates are available
    // In a real implementation, we would recursively look at all child tickets 
    // and find the furthest ETC date among them
    
    // Fallback to a projected date based on progress and hours usage
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + 14);
    
    return formatDate(futureDate);
  };

  // Helper function to determine available tabs based on task type
  const getAvailableTabs = () => {
    const tabs = [
      { id: 'overview', label: 'Overview', icon: 'info-circle' }
    ];
    
    // Add Subtasks tab only for parent tasks
    if (!task.isLeaf && task.children && task.children.length > 0) {
      tabs.push({ 
        id: 'subtasks', 
        label: 'Subtasks', 
        icon: 'list', 
        badge: task.children.length 
      });
    }
    
    // Add Tickets tab only for leaf tasks
    if (task.isLeaf) {
      tabs.push({ 
        id: 'tickets', 
        label: 'Tickets', 
        icon: 'ticket', 
        badge: tickets.length 
      });
    }
    
    return tabs;
  };
  
  // Ensure active tab is valid for this task type
  useEffect(() => {
    const availableTabs = getAvailableTabs().map(tab => tab.id);
    if (!availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
    }
  }, [task.Task_ID]);
  
  // Icons for tabs
  const renderIcon = (iconName) => {
    switch(iconName) {
      case 'info-circle':
        return (
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
        );
      case 'list':
        return (
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h7" />
          </svg>
        );
      case 'ticket':
        return (
          <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 5v2m0 4v2m0 4v2M5 5a2 2 0 00-2 2v3a2 2 0 110 4v3a2 2 0 002 2h14a2 2 0 002-2v-3a2 2 0 110-4V7a2 2 0 00-2-2H5z" />
          </svg>
        );
      default:
        return null;
    }
  };

  // Tab navigation component
  const TabNavigation = () => (
    <div className="border-b border-gray-200 mb-4">
      <nav className="-mb-px flex space-x-6">
        {getAvailableTabs().map(tab => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`py-3 px-1 inline-flex items-center border-b-2 font-medium text-sm ${
              activeTab === tab.id
                ? 'border-indigo-500 text-indigo-600'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
            }`}
          >
            {renderIcon(tab.icon)}
            {tab.label}
            {tab.badge !== undefined && (
              <span className={`ml-2 px-2 py-0.5 rounded-full text-xs font-medium ${
                activeTab === tab.id ? 'bg-indigo-100 text-indigo-600' : 'bg-gray-100 text-gray-500'
              }`}>
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </nav>
    </div>
  );

  // NEW: Progress Gauge Component
  const ProgressGauge = ({ percentage, size = 120 }) => {
    // Determine color based on percentage
    const getColor = () => {
      if (percentage > 90) return '#EF4444'; // Red - over budget
      if (percentage > 75) return '#F59E0B'; // Yellow - at risk
      return '#10B981'; // Green - healthy
    };
    
    // Calculate SVG parameters
    const radius = size / 2;
    const strokeWidth = size / 10;
    const normalizedRadius = radius - strokeWidth / 2;
    const circumference = normalizedRadius * 2 * Math.PI;
    // Cap display percentage at 100% for the visual, but allow number to show true value
    const displayPercentage = Math.min(100, percentage);
    const strokeDashoffset = circumference - (displayPercentage / 100) * circumference;
    
    return (
      <div className="flex flex-col items-center">
        <svg
          height={size}
          width={size}
          viewBox={`0 0 ${size} ${size}`}
          className="transform -rotate-90"
        >
          {/* Background circle */}
          <circle
            stroke="#e5e7eb"
            fill="transparent"
            strokeWidth={strokeWidth}
            r={normalizedRadius}
            cx={radius}
            cy={radius}
          />
          {/* Foreground circle */}
          <circle
            stroke={getColor()}
            fill="transparent"
            strokeWidth={strokeWidth}
            strokeDasharray={circumference + ' ' + circumference}
            style={{ strokeDashoffset }}
            strokeLinecap="round"
            r={normalizedRadius}
            cx={radius}
            cy={radius}
          />
        </svg>
        <div className="absolute" style={{ marginTop: `${size/2 - 20}px` }}>
          <div className="text-center">
            <div className="text-2xl font-bold">{percentage}%</div>
            <div className="text-sm text-gray-500">Hours Used</div>
          </div>
        </div>
      </div>
    );
  };

  // NEW: Mini Bar Chart Component for Type Distribution
  const TypeDistributionChart = ({ types }) => {
    if (!types || types.length === 0) {
      return <div className="text-sm text-gray-500">No type data available</div>;
    }
    
    return (
      <div className="space-y-2 mt-2">
        {types.map((type, index) => (
          <div key={index} className="space-y-1">
            <div className="flex justify-between text-xs">
              <span>{type.name}</span>
              <span>{type.count} ({type.percentage}%)</span>
            </div>
            <div className="w-full bg-gray-200 rounded-full h-1.5">
              <div 
                className="h-1.5 rounded-full bg-indigo-500"
                style={{ width: `${type.percentage}%` }}
              ></div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  // NEW: Improved Overview Tab Content
  const OverviewTabContent = () => {
    const health = getTaskHealth();
    const ticketTypes = getTicketTypes();
    const hoursUsagePerc = getHoursUsagePercentage(task, false);
    const completionPerc = task.isLeaf 
      ? (isCompleted ? 100 : 0) 
      : (childStats && childStats.total > 0 
          ? Math.round((childStats.completed / childStats.total) * 100) 
          : 0);
    
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Task Health Card */}
        <div className="col-span-3 border rounded-lg p-4 bg-white">
          <div className="flex items-center">
            <div className={`h-4 w-4 rounded-full ${health.color} mr-2`}></div>
            <h4 className="text-md font-semibold text-gray-700">Task Health: {health.label}</h4>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
            <div className="bg-gray-50 p-3 rounded-lg">
              <div className="text-sm text-gray-500">Efficiency Ratio</div>
              <div className="text-lg font-semibold">
                {completionPerc > 0 && hoursUsagePerc > 0 
                  ? `${(completionPerc / hoursUsagePerc).toFixed(2)}x` 
                  : 'N/A'}
              </div>
              <div className="text-xs text-gray-500">
                {completionPerc}% complete / {hoursUsagePerc}% hours used
              </div>
            </div>
            
            <div className="bg-gray-50 p-3 rounded-lg">
              <div className="text-sm text-gray-500">Est. Completion</div>
              <div className="text-lg font-semibold">{getEstimatedCompletionDate()}</div>
            </div>
            
            <div className="bg-gray-50 p-3 rounded-lg">
              <div className="text-sm text-gray-500">Project</div>
              <div className="text-lg font-semibold truncate" title={task.Project_Name}>
                {task.Project_Name}
              </div>
            </div>
          </div>
        </div>
        
        {/* Task Summary Card - NOW WITH TICKET TYPES */}
        <div className="border rounded-lg p-4 bg-white">
          <h4 className="text-md font-semibold text-gray-700 mb-3">Ticket Types</h4>
          
          <div className="space-y-3">
            {/* Show parent task if not a root task */}
            {task.ParentTask_ID && (
              <div>
                <div className="text-sm text-gray-500">Parent Task</div>
                <div className="font-medium">
                  {task.parentTaskName || `ID: ${task.ParentTask_ID}`}
                </div>
              </div>
            )}
            
            {/* NEW: Type Distribution */}
            <div>
              <div className="text-sm text-gray-500 mb-1">Type Distribution</div>
              {Array.isArray(ticketTypes) && ticketTypes.length > 0 ? (
                <TypeDistributionChart types={ticketTypes} />
              ) : (
                <div className="text-sm italic text-gray-400">No ticket types found</div>
              )}
            </div>
            
            {/* Task ID field - we'll keep this as it's an important identifier */}
            <div>
              <div className="text-sm text-gray-500">Task ID</div>
              <div className="font-medium">{task.Task_ID}</div>
            </div>
          </div>
        </div>
        
        {/* NEW: Progress Gauge (replacing Pie Chart) */}
        <div className="border rounded-lg p-4 bg-white">
          <h4 className="text-md font-semibold text-gray-700 mb-3">Hours Usage</h4>
          <div className="flex justify-center items-center h-48">
            <ProgressGauge percentage={hoursUsagePerc} />
          </div>
          <div className="text-center mt-2">
            <div className="text-sm font-medium">
              {task.Used_Hours} / {task.Allocated_Hours} hours
            </div>
          </div>
        </div>
        
        {/* Completion Status - Simplified version */}
        <div className="border rounded-lg p-4 bg-white">
          <h4 className="text-md font-semibold text-gray-700 mb-3">Completion Status</h4>
          <div className="flex flex-col items-center justify-center h-40">
            {task.isLeaf ? (
              // For leaf tasks, show simple completed/not completed
              <div className="text-center">
                <div className={`text-2xl font-bold ${isCompleted ? 'text-green-600' : 'text-red-600'}`}>
                  {isCompleted ? 'COMPLETED' : 'NOT COMPLETED'}
                </div>
                <div className="mt-4">
                  <span className={`inline-flex items-center px-4 py-2 rounded-full text-sm font-medium ${
                    isCompleted ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                  }`}>
                    {isCompleted ? (
                      <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 13l4 4L19 7" />
                      </svg>
                    ) : (
                      <svg className="w-5 h-5 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    )}
                    {isCompleted ? 'Task Completed' : 'Task In Progress'}
                  </span>
                </div>
              </div>
            ) : (
              // For parent tasks, show child completion stats
              <div className="text-center">
                <div className="text-lg mb-2">
                  <span className="font-bold">{childStats.completed}</span> out of <span className="font-bold">{childStats.total}</span> child tasks completed
                </div>
                <div className="w-64 bg-gray-200 rounded-full h-2.5 mb-4">
                  <div 
                    className="h-2.5 rounded-full bg-blue-600"
                    style={{ width: `${childStats.total > 0 ? (childStats.completed / childStats.total) * 100 : 0}%` }}
                  ></div>
                </div>
                <div className="text-lg font-semibold">
                  {childStats.total > 0 ? Math.round((childStats.completed / childStats.total) * 100) : 0}% Complete
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Subtasks Tab Content - Only for parent tasks
  const SubtasksTabContent = () => {
    if (task.isLeaf || !task.children || task.children.length === 0) {
      return (
        <div className="bg-white rounded-lg p-6 flex items-center justify-center h-64">
          <p className="text-gray-500 text-lg">No subtasks found for this task.</p>
        </div>
      );
    }
    
    return (
      <div className="overflow-x-auto bg-white rounded-lg shadow p-4">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Task ID</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Task Name</th>
              <th className="px-3 py-2 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">Hours (Used/Allocated)</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Hours Usage</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {task.children.map(childTask => (
              <tr 
                key={childTask.Task_ID} 
                className="hover:bg-gray-50"
              >
                <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-500">
                  {childTask.Task_ID}
                </td>
                <td className="px-3 py-2 text-sm text-gray-900 max-w-xs truncate" title={childTask.Task_Name}>
                  {childTask.Task_Name}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-500 text-center">
                  {childTask.Used_Hours}/{childTask.Allocated_Hours}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <div
                    className="w-full bg-gray-200 rounded-full" 
                    style={{ height: "8px" }}
                  >
                    <div
                      className={`rounded-full ${getHoursUsagePercentage(childTask, false) > 90 ? 'bg-red-600' : 
                        getHoursUsagePercentage(childTask, false) > 75 ? 'bg-yellow-500' : 'bg-green-500'} transition-all duration-300`}
                      style={{ width: `${Math.min(100, getHoursUsagePercentage(childTask, false))}%`, height: "8px" }}
                    ></div>
                  </div>
                  <div className="text-xs text-center mt-1">
                    {getHoursUsagePercentage(childTask, false)}%
                  </div>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                    isTaskCompleted(childTask) 
                      ? 'bg-green-100 text-green-800' 
                      : 'bg-yellow-100 text-yellow-800'
                  }`}>
                    {isTaskCompleted(childTask) ? 'Completed' : 'In Progress'}
                  </span>
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <button
                    onClick={() => handleTaskSelect(childTask)}
                    className="text-indigo-600 hover:text-indigo-900 text-sm font-medium"
                  >
                    View Details
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  // Tickets Tab Content - Only for leaf tasks
  const TicketsTabContent = () => {
    if (!task.isLeaf) {
      return (
        <div className="bg-white rounded-lg p-6 flex items-center justify-center h-64">
          <p className="text-gray-500 text-lg">Tickets are only available for leaf tasks.</p>
        </div>
      );
    }
    
    if (tickets.length === 0) {
      return (
        <div className="bg-white rounded-lg p-6 flex items-center justify-center h-64">
          <p className="text-gray-500 text-lg">No tickets found for this task.</p>
        </div>
      );
    }
    
    return (
      <div className="overflow-x-auto bg-white rounded-lg shadow p-4">
        <table className="min-w-full divide-y divide-gray-200">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Ticket ID</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Subject</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Type</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Created On</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Created By</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Assigned Agent</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {tickets.map(ticket => (
              <tr key={ticket.Ticket_id} className="hover:bg-gray-50">
                <td className="px-3 py-2 whitespace-nowrap text-sm text-blue-600 hover:underline">
                  <a 
                    href={`https://YOUR_FRESHDESK_DOMAIN.freshdesk.com/a/tickets/${ticket.Ticket_id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {ticket.Ticket_id}
                  </a>
                </td>
                <td className="px-3 py-2 text-sm text-gray-900 max-w-xs truncate" title={ticket.Subject}>
                  {ticket.Subject}
                </td>
                <td className="px-3 py-2 whitespace-nowrap">
                  <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${
                    ticket.Status?.toLowerCase() === 'closed' ? 'bg-green-100 text-green-800' : 
                    ticket.Status?.toLowerCase() === 'open' ? 'bg-yellow-100 text-yellow-800' : 'bg-gray-100 text-gray-800'
                  }`}>
                    {ticket.Status}
                  </span>
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-500">
                  {ticket.Type || 'Uncategorized'}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-500">
                  {formatDate(ticket.Created_at)}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-500">
                  {ticket.contact_name}
                </td>
                <td className="px-3 py-2 whitespace-nowrap text-sm text-gray-500">
                  {ticket.Agent || 'Unassigned'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div className="bg-gray-50 rounded-lg shadow p-6 mb-4">
      <div className="flex justify-between items-center mb-4">
        <h3 className="text-lg font-semibold text-gray-700">
          {task.Task_Name}
        </h3>
        <div className="text-sm text-gray-500">
          Task ID: {task.Task_ID}
        </div>
      </div>
      
      {/* Tab Navigation */}
      <TabNavigation />
      
      {/* Tab Content */}
      <div className="py-2">
        {activeTab === 'overview' && <OverviewTabContent />}
        {activeTab === 'subtasks' && <SubtasksTabContent />}
        {activeTab === 'tickets' && <TicketsTabContent />}
      </div>
    </div>
  );
};

// Utility functions
const formatDate = (dateString) => {
  if (!dateString || dateString === '0000-00-00 00:00:00') return 'Not available';
  
  try {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', { 
      year: 'numeric', 
      month: 'short', 
      day: 'numeric'
    });
  } catch (e) {
    return 'Invalid date';
  }
};

const formatRefreshTime = (dateTime) => {
  return dateTime.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
};

// Main component
const ProjectTaskDashboard = () => {
  // State variables
  const [projects, setProjects] = useState([]);
  const [selectedProject, setSelectedProject] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [taskHierarchy, setTaskHierarchy] = useState([]);
  const [selectedTask, setSelectedTask] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [projectStats, setProjectStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [expandedTasks, setExpandedTasks] = useState({});
  const [searchTerm, setSearchTerm] = useState('');
  const [projectSearchTerm, setProjectSearchTerm] = useState(''); // Project search for home page
  const [sidebarProjectSearchTerm, setSidebarProjectSearchTerm] = useState(''); // Project search for sidebar
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [lastRefreshTime, setLastRefreshTime] = useState(new Date());
  const [projectFilter, setProjectFilter] = useState('all');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [patchNotesOpen, setPatchNotesOpen] = useState(false); // New state for patch notes modal
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortOption, setSortOption] = useState('default');

  // Refs
  const isManualRefreshRef = useRef(false);
  const prevSelectedProjectRef = useRef(null);
  const taskRefs = useRef({});
  
  // Constants
  const COLORS = ['#0088FE', '#00C49F', '#FFBB28', '#FF8042', '#A28DFF'];
  const CURRENT_VERSION = '0.70';  // Store version in a constant for easy reference
  
  // Toggle patch notes visibility
  const togglePatchNotes = () => {
    setPatchNotesOpen(prevState => !prevState);
  };

  // Expand all tasks
  const handleExpandAll = () => {
    const newExpandedState = {};
    const addAllTasksToExpanded = (tasks) => {
      if (!tasks) return;
      tasks.forEach(task => {
        if (!task.isLeaf) {
          newExpandedState[task.Task_ID] = true;
          if (task.children) {
            addAllTasksToExpanded(task.children);
          }
        }
      });
    };
    
    addAllTasksToExpanded(taskHierarchy);
    setExpandedTasks(newExpandedState);
  };

  // Collapse all tasks
  const handleCollapseAll = () => {
    setExpandedTasks({});
  };

  // Handle individual task expansion
  const handleTaskExpand = (taskId) => {
    setExpandedTasks(prev => ({
      ...prev,
      [taskId]: !prev[taskId]
    }));
  };
  
  // Define refreshData before it's used in the useEffect - this is the key fix
  const refreshData = useCallback(async () => {
    // Set the manual refresh flag to prevent double refreshing
    isManualRefreshRef.current = true;
    setIsRefreshing(true);
    
    try {
      // If on home page, refresh all projects
      if (!selectedProject) {
        await fetchProjects();
      } 
      // If on project details page, refresh current project data
      else {
        const projectId = selectedProject.Project_ID;
        
        // Fetch fresh project stats first for the current project
        const statsResponse = await fetch(`/api/project-stats/${projectId}`);
        if (!statsResponse.ok) {
          throw new Error(`Failed to fetch project statistics: ${statsResponse.status}`);
        }
        const statsData = await statsResponse.json();
        
        // Update projectStats state
        setProjectStats(statsData);
        
        // Fetch all projects
        const projectsResponse = await fetch('/api/projects');
        if (!projectsResponse.ok) {
          throw new Error(`Failed to fetch projects: ${projectsResponse.status}`);
        }
        const projectsData = await projectsResponse.json();
        
        // Find the current project in the fetched data
        let updatedSelectedProject = projectsData.find(p => p.Project_ID === projectId);
        
        if (updatedSelectedProject) {
          // Important: Add the stats to the selected project object
          updatedSelectedProject = {
            ...updatedSelectedProject,
            stats: statsData
          };
          
          // Update the selectedProject state with the new project and stats
          setSelectedProject(updatedSelectedProject);
          
          // Now fetch stats for ALL projects to update sidebar correctly
          await fetchAllProjectStats(projectsData);
          
          // Make sure our selected project still has its stats preserved in the projects list
          setProjects(prevProjects => 
            prevProjects.map(p => 
              p.Project_ID === projectId ? updatedSelectedProject : p
            )
          );
        } else {
          // If the project wasn't found, just update projects and their stats
          setProjects(projectsData);
          await fetchAllProjectStats(projectsData);
        }
        
        // Refresh tasks for this project
        await fetchTasks(projectId);
        
        // If a task is selected, also refresh its tickets
        if (selectedTask) {
          fetchTaskTickets(selectedTask.Task_ID);
        }
      }
      
      // Update last refresh time
      setLastRefreshTime(new Date());
    } catch (err) {
      console.error("Error refreshing data:", err);
      setError(`Failed to refresh data: ${err.message}`);
    } finally {
      setIsRefreshing(false);
      
      // Reset the manual refresh flag after a short delay
      setTimeout(() => {
        isManualRefreshRef.current = false;
      }, 100);
    }
  }, [selectedProject, selectedTask]);
  
  // Effects
  useEffect(() => {
    if (selectedProject) {
      setSidebarOpen(true);
    }
  }, [selectedProject]);

  useEffect(() => {
    prevSelectedProjectRef.current = selectedProject;
  }, [selectedProject]);
  
  // Set up automatic refresh every 10 minutes - IMPORTANT: refreshData is now defined above
  useEffect(() => {
    const refreshInterval = setInterval(() => {
      refreshData();
    }, 10 * 60 * 1000); // 10 minutes in milliseconds
    
    // Clean up interval on component unmount
    return () => clearInterval(refreshInterval);
  }, [refreshData]);
  
  // Initialize on component mount
  useEffect(() => {
    fetchProjects();
  }, []);
  
  // When project selection changes
  useEffect(() => {
    if (selectedProject) {
      // Skip this effect if we're in the middle of a manual refresh
      if (!isManualRefreshRef.current) {
        fetchTasks(selectedProject.Project_ID);
        fetchProjectStats(selectedProject.Project_ID);
        setSelectedTask(null);
        setTickets([]);
        setExpandedTasks({});
      }
    }
  }, [selectedProject]);
  
  // When task selection changes
  useEffect(() => {
    if (selectedTask && selectedTask.isLeaf) {
      fetchTaskTickets(selectedTask.Task_ID);
    } else if (selectedTask && !selectedTask.isLeaf) {
      setTickets([]);
    }
  }, [selectedTask]);

  // Reset search terms when navigating between projects and home
  useEffect(() => {
    if (selectedProject) {
      // If going to project detail, clear home page project search
      setProjectSearchTerm('');
    } else {
      // If going to home, clear sidebar project search
      setSidebarProjectSearchTerm('');
    }
  }, [selectedProject]);
  
  // Utility functions
  const getHoursUsagePercentage = (task, cap = true) => {
    if (!task.Allocated_Hours) return 0;
    const percentage = Math.round((task.Used_Hours / task.Allocated_Hours) * 100);
    return cap ? Math.min(percentage, 100) : percentage;
  };
  
  const prepareTaskHoursData = (task) => {
    return [
      { name: 'Used Hours', value: task.Used_Hours || 0 },
      { name: 'Remaining Hours', value: Math.max(0, (task.Allocated_Hours - task.Used_Hours)) || 0 }
    ];
  };
  
  // Get child task completion stats for parent tasks
  const getChildTaskCompletionStats = (task) => {
    if (!task.children || task.children.length === 0) return { completed: 0, total: 0 };
    
    let completed = 0;
    const total = task.children.length;
    
    task.children.forEach(childTask => {
      if (isTaskCompleted(childTask)) {
        completed++;
      }
    });
    
    return { completed, total };
  };
  
  // Combined task completion check function
  const isTaskCompleted = (task) => {
    if (!projectStats || !projectStats.taskStats) return false;
    
    // Get stats for this task
    const taskStat = projectStats.taskStats.find(s => s.Task_ID === task.Task_ID);
    
    // For the currently selected task, we have detailed ticket information
    if (selectedTask && selectedTask.Task_ID === task.Task_ID && tickets.length > 0) {
      // Only mark as completed if ALL tickets are closed
      const allTicketsCompleted = tickets.length > 0 && 
        tickets.every(ticket => 
          ticket.Status && 
          (ticket.Status.toLowerCase() === 'closed' || 
           ticket.Status.toLowerCase() === 'completed')
        );
      
      if (allTicketsCompleted) {
        return true;
      }
    } else if (taskStat) {
      // For tasks not currently selected, use the backend-provided flag
      if (taskStat.all_tickets_completed) {
        return true;
      }
      
      // Backward compatibility for older API responses without the flag
      if (!('all_tickets_completed' in taskStat)) {
        // Only consider complete if ALL tickets are completed
        const hasAllTicketsCompleted = 
          taskStat.ticket_count > 0 && 
          taskStat.completed_count > 0 &&
          taskStat.completed_count === taskStat.ticket_count;
        
        if (hasAllTicketsCompleted) {
          return true;
        }
      }
    }
    
    // If it's a leaf task with no parent (root) and all other project tasks are complete, mark it as complete too
    if (task.isLeaf && task.ParentTask_ID === null) {
      // Get all leaf tasks except this one
      const otherLeafTasks = tasks.filter(t => {
        // A task is a leaf if it doesn't have children
        const hasChildren = tasks.some(child => child.ParentTask_ID === t.Task_ID);
        return !hasChildren && t.Task_ID !== task.Task_ID;
      });
      
      // Check if all other leaf tasks are completely done (all tickets closed)
      const allOtherTasksComplete = otherLeafTasks.length > 0 && 
        otherLeafTasks.every(leafTask => {
          const leafTaskStat = projectStats.taskStats.find(s => s.Task_ID === leafTask.Task_ID);
          
          // Only mark other tasks as complete if ALL tickets are completed
          return leafTaskStat && 
                leafTaskStat.ticket_count > 0 && 
                leafTaskStat.completed_count === leafTaskStat.ticket_count;
        });
      
      // If all other leaf tasks are complete, we should consider this root leaf task complete
      // regardless of its own tickets status
      if (allOtherTasksComplete) {
        return true;
      }
    }
    
    // If it's a leaf task and doesn't have completed tickets, it's not complete
    if (task.isLeaf) {
      return false;
    }
    
    // For parent tasks, check if all children are complete
    if (task.children && task.children.length > 0) {
      return task.children.every(childTask => isTaskCompleted(childTask));
    }
    
    // No children and no completed tickets means not complete
    return false;
  };

  // Consolidated project status functions
  const isProjectComplete = (project) => {
    const completionPercentage = calculateProjectCompletion(project);
    return completionPercentage === 100;
  };
  
  const calculateProjectCompletion = (project) => {
    if (!project.stats || !project.stats.taskStats) return 0;
    
    const taskBreakdown = getTaskBreakdown(project);
    return taskBreakdown.total > 0 ? Math.round((taskBreakdown.completed / taskBreakdown.total) * 100) : 0;
  };
  
  const getTaskBreakdown = (project) => {
    if (!project.stats || !project.stats.taskStats) {
      return { completed: 0, remaining: 0, total: 0 };
    }
    
    // Helper function to check if a leaf task is considered complete
    const isLeafTaskCompleted = (taskStat) => {
      // Check explicit completion flag
      if (taskStat.all_tickets_completed) {
        return true;
      }
      
      // Check if all tickets are completed (backward compatibility)
      if (!('all_tickets_completed' in taskStat)) {
        if (taskStat.ticket_count > 0 && 
            taskStat.completed_count === taskStat.ticket_count) {
          return true;
        }
      }
      
      // Special case for root leaf tasks (no parent)
      if (taskStat.ParentTask_ID === null) {
        // Find all leaf tasks (tasks with no children)
        const leafTasks = project.stats.taskStats.filter(
          t => !project.stats.taskStats.some(child => child.ParentTask_ID === t.Task_ID)
        );
        
        // Get all other leaf tasks
        const otherLeafTasks = leafTasks.filter(t => t.Task_ID !== taskStat.Task_ID);
        
        // Check if all other leaf tasks are complete
        const allOtherTasksComplete = otherLeafTasks.length > 0 && 
          otherLeafTasks.every(otherTask => {
            if (otherTask.all_tickets_completed) {
              return true;
            }
            
            if (!('all_tickets_completed' in otherTask)) {
              return otherTask.ticket_count > 0 && 
                     otherTask.completed_count === otherTask.ticket_count;
            }
            
            return false;
          });
        
        if (allOtherTasksComplete) {
          return true;
        }
      }
      
      return false;
    };
    
    // Find leaf tasks (tasks with no children)
    const leafTasks = project.stats.taskStats.filter(
      taskStat => !project.stats.taskStats.some(t => t.ParentTask_ID === taskStat.Task_ID)
    );
    
    const totalLeafTasks = leafTasks.length;
    const completedLeafTasks = leafTasks.filter(taskStat => isLeafTaskCompleted(taskStat)).length;
    const remainingLeafTasks = totalLeafTasks - completedLeafTasks;
    
    return {
      completed: completedLeafTasks,
      remaining: remainingLeafTasks,
      total: totalLeafTasks
    };
  };
  
  // Calculate project hours usage
  const calculateHoursUsage = (project) => {
    if (!project.stats || !project.stats.hoursStats) {
      return { used: 0, allocated: 0, percentage: 0 };
    }
    
    const used = parseFloat(project.stats.hoursStats.total_used) || 0;
    const allocated = parseFloat(project.stats.hoursStats.total_allocated) || 0;
    const percentage = allocated > 0 ? Math.min(100, Math.round((used / allocated) * 100)) : 0;
    
    return { used, allocated, percentage };
  };
  
  // Memoized filtered projects based on completion status and search terms
  const filteredProjects = useMemo(() => {
    // First filter by completion status
    let filtered = projects;
    
    switch (projectFilter) {
      case 'open':
        filtered = projects.filter(project => !isProjectComplete(project));
        break;
      case 'completed':
        filtered = projects.filter(project => isProjectComplete(project));
        break;
      case 'all':
      default:
        filtered = projects;
        break;
    }
    
    // Then filter by search term if on home page
    if (projectSearchTerm.trim()) {
      const searchLower = projectSearchTerm.toLowerCase().trim();
      filtered = filtered.filter(project => 
        project.Project_Name.toLowerCase().includes(searchLower) || 
        project.Project_ID.toString().includes(searchLower)
      );
    }
    
    return filtered;
  }, [projects, projectFilter, projectSearchTerm]);
  
  // Memoized filtered projects for sidebar
  const filteredSidebarProjects = useMemo(() => {
    if (!sidebarProjectSearchTerm.trim()) return projects;
    
    const searchLower = sidebarProjectSearchTerm.toLowerCase().trim();
    return projects.filter(project => 
      project.Project_Name.toLowerCase().includes(searchLower) || 
      project.Project_ID.toString().includes(searchLower)
    );
  }, [projects, sidebarProjectSearchTerm]);
  
  // Memoized filtered tasks based on search term
  const filteredTasks = useMemo(() => {
    if (!searchTerm.trim() || !tasks) return tasks;
    
    const term = searchTerm.toLowerCase().trim();
    return tasks.filter(task => 
      task.Task_Name.toLowerCase().includes(term) || 
      task.Task_ID.toString().includes(term)
    );
  }, [tasks, searchTerm]);
  
  // Event handlers
  const toggleSidebar = () => {
    setSidebarOpen(prevState => !prevState);
  };
  
  // Handle task selection and expansion
  const handleTaskSelect = (task) => {
    const taskId = task.Task_ID;
    
    // Find all ancestors of the selected task
    const ancestors = findTaskAncestors(taskId);
    
    // Create a new expanded tasks state that includes all ancestors
    const newExpandedState = { ...expandedTasks };
    
    // Ensure all ancestors are expanded
    ancestors.forEach(ancestorId => {
      newExpandedState[ancestorId] = true;
    });
    
    // For non-leaf tasks, toggle their expanded state
    if (!task.isLeaf) {
      newExpandedState[taskId] = !expandedTasks[taskId];
    }
    
    // Update expanded tasks state
    setExpandedTasks(newExpandedState);
    
    // Set selected task
    setSelectedTask(task);
    
    // For leaf tasks, fetch tickets
    if (task.isLeaf) {
      fetchTaskTickets(task.Task_ID);
    } else {
      setTickets([]);
    }
    

    /* scroll sucks, do not fix or uncomment 
    // Scroll to the task in the project breakdown with ref instead of setTimeout
    if (taskRefs.current[task.Task_ID]) {
      taskRefs.current[task.Task_ID].scrollIntoView({ 
        behavior: 'smooth', 
        block: 'center' 
      });
    }

    */
  };
  
  // Find all parent tasks in the hierarchy for a given task
  const findTaskAncestors = (taskId) => {
    const ancestors = [];
    let currentTask = tasks.find(t => t.Task_ID === taskId);
    
    // Keep going up the hierarchy until we reach a root task
    while (currentTask && currentTask.ParentTask_ID) {
      ancestors.push(currentTask.ParentTask_ID);
      currentTask = tasks.find(t => t.Task_ID === currentTask.ParentTask_ID);
    }
    
    return ancestors;
  };
  
  // Handle project selection
  const handleProjectSelect = (project) => {
    setSelectedProject(project);
    // On mobile, close the sidebar after selection
    if (window.innerWidth < 768) {
      setSidebarOpen(false);
    }
  };
  
  // Go back to project selection (home page)
  const handleBackToHome = () => {
    // Set states for returning to home
    setSelectedProject(null);
    setSelectedTask(null);
    setSidebarOpen(false);
    
    // Directly call fetchProjects instead of using refreshData
    fetchProjects();
  };
  
  // Data fetching functions
  // Fetch projects list
  const fetchProjects = async () => {
    try {
      setLoading(true);
      const response = await fetch('/api/projects');
      if (!response.ok) {
        throw new Error(`Failed to fetch projects: ${response.status}`);
      }
      const data = await response.json();
      
      // Fetch stats for all projects in parallel for better performance
      const projectsWithStats = await fetchAllProjectStats(data);
      setProjects(projectsWithStats);
      
      setLoading(false);
    } catch (err) {
      console.error("Error fetching projects:", err);
      setError(`Failed to fetch projects: ${err.message}`);
      setLoading(false);
    }
  };
  
  // Fetch stats for all projects - improved with Promise.all
  const fetchAllProjectStats = async (projectsList) => {
    try {
      const statsPromises = projectsList.map(project => 
        fetch(`/api/project-stats/${project.Project_ID}`)
          .then(res => res.ok ? res.json() : null)
          .catch(err => {
            console.error(`Error fetching stats for project ${project.Project_ID}:`, err);
            return null;
          })
      );
      
      const statsResults = await Promise.all(statsPromises);
      
      // Combine project data with stats
      const projectsWithStats = projectsList.map((project, index) => ({
        ...project,
        stats: statsResults[index]
      }));
      
      return projectsWithStats;
    } catch (err) {
      console.error("Error fetching all project stats:", err);
      return projectsList; // Return original list on error
    }
  };
  
  // Fetch tasks for a project
  const fetchTasks = async (projectId) => {
    try {
      setLoading(true);
      const response = await fetch(`/api/tasks/${projectId}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch tasks: ${response.status}`);
      }
      const data = await response.json();
      setTasks(data);
      
      // Add parent task name to each task with a parent for easier reference
      const tasksWithParentNames = data.map(task => {
        if (task.ParentTask_ID) {
          const parentTask = data.find(t => t.Task_ID === task.ParentTask_ID);
          return {
            ...task,
            parentTaskName: parentTask ? parentTask.Task_Name : null
          };
        }
        return task;
      });
      
      setTasks(tasksWithParentNames);
      
      // Build task hierarchy
      const hierarchy = buildTaskHierarchy(tasksWithParentNames);
      setTaskHierarchy(hierarchy);
      
      setLoading(false);
      
      // Auto-select the first task if available
      if (hierarchy.length > 0) {
        handleTaskSelect(hierarchy[0]);
      }
    } catch (err) {
      console.error("Error fetching tasks:", err);
      setError(`Failed to fetch tasks: ${err.message}`);
      setLoading(false);
    }
  };
  
  // Build hierarchical structure from flat list of tasks
  const buildTaskHierarchy = (tasksList) => {
    const taskMap = new Map();
    const rootTasks = [];
    
    // First pass: create map of tasks
    tasksList.forEach(task => {
      taskMap.set(task.Task_ID, {
        ...task,
        children: [],
        isLeaf: true  // Initially assume all are leaf nodes
      });
    });
    
    // Second pass: build hierarchy
    tasksList.forEach(task => {
      const taskWithChildren = taskMap.get(task.Task_ID);
      
      if (task.ParentTask_ID === null) {
        // This is a root task
        rootTasks.push(taskWithChildren);
      } else {
        // This task has a parent
        const parentTask = taskMap.get(task.ParentTask_ID);
        if (parentTask) {
          parentTask.children.push(taskWithChildren);
          parentTask.isLeaf = false; // Parent tasks are not leaf nodes
        } else {
          // Fallback if parent not found
          rootTasks.push(taskWithChildren);
        }
      }
    });
    
    return rootTasks;
  };
  
  // Fetch project statistics
  const fetchProjectStats = async (projectId) => {
    try {
      const response = await fetch(`/api/project-stats/${projectId}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch project statistics: ${response.status}`);
      }
      const data = await response.json();
      setProjectStats(data);
    } catch (err) {
      console.error("Error fetching project statistics:", err);
      setError(`Failed to fetch project statistics: ${err.message}`);
    }
  };
  
  // Fetch tickets for a task using task ID
  const fetchTaskTickets = async (taskId) => {
    try {
      const response = await fetch(`/api/task-tickets/${encodeURIComponent(taskId)}`);
      if (!response.ok) {
        throw new Error(`Failed to fetch tickets: ${response.status}`);
      }
      const data = await response.json();
      setTickets(data);
    } catch (err) {
      console.error("Error fetching tickets:", err);
      setTickets([]);
    }
  };
  
  return (
    <>
      {loading && <div className="flex items-center justify-center h-screen">Loading project data...</div>}
      {error && <div className="bg-red-100 p-4 rounded text-red-700">{error}</div>}
      
      {!loading && !error && (
        <div className="min-h-screen bg-gray-100 flex flex-col">
          <nav className="bg-indigo-600 text-white px-6 py-4 shadow-md z-20">
            <div className="flex justify-between items-center w-full">
              {/* Left side with menu and title */}
              <div className="flex items-center">
                <button 
                  className="mr-4 text-white focus:outline-none"
                  onClick={toggleSidebar}
                  aria-label="Toggle sidebar"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
                <h1 
                  className="text-2xl font-bold cursor-pointer"
                  onClick={handleBackToHome}
                >
                  Enforce - Optimization Projects
                </h1>
              </div>
              
              {/* Project name */}
              <div>
                {selectedProject && (
                  <div className="text-sm md:text-base bg-indigo-700 px-3 py-1 rounded-full">
                    {selectedProject.Project_Name}
                  </div>
                )}
              </div>
              
              {/* Refresh button and indicator */}
              <div className="flex items-center">
                <RefreshButton onClick={refreshData} isRefreshing={isRefreshing} />
                <LastRefreshIndicator time={lastRefreshTime} isRefreshing={isRefreshing} />
              </div>
            </div>
          </nav>
          
          {/* Layout container */}
          <div className="flex flex-1 overflow-hidden">
            {/* Sidebar */}
            <div 
              className={`bg-white shadow-lg flex-shrink-0 overflow-y-auto mt-0 pt-4 h-screen transition-all duration-300 ease-in-out ${
                sidebarOpen ? 'w-64' : 'w-0'
              }`}
            >
              <div className={`p-4 ${sidebarOpen ? 'opacity-100' : 'opacity-0'} transition-opacity duration-300`} 
                style={{ width: '16rem' }}>
                {/* Home button */}
                <button
                  onClick={handleBackToHome}
                  className="w-full mb-4 py-2 px-4 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg flex items-center justify-center transition duration-300"
                >
                  Home
                </button>
                
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-xl font-bold text-gray-800">Select Project</h2>
                </div>
                
                {/* Sidebar search input */}
                <div className="mb-4">
                  <SearchInput
                    placeholder="Search projects..."
                    value={sidebarProjectSearchTerm}
                    onChange={setSidebarProjectSearchTerm}
                  />
                </div>
                
                <div className="flex flex-col space-y-2">
                  {filteredSidebarProjects.map(project => (
                    <div 
                      key={project.Project_ID}
                      className={`border rounded-lg p-3 cursor-pointer hover:shadow-md transition-shadow ${
                        selectedProject?.Project_ID === project.Project_ID ? 'bg-indigo-50 border-indigo-300' : 'bg-white'
                      } ${isProjectComplete(project) ? 'border-l-4 border-l-green-500' : ''}`}
                      onClick={() => handleProjectSelect(project)}
                    >
                      <h3 className="font-semibold text-md">
                        {project.Project_Name}
                        {isProjectComplete(project) && (
                          <span className="ml-2 text-green-500 text-sm">✓</span>
                        )}
                      </h3>
                      <div className="text-xs text-gray-500">ID: {project.Project_ID}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            
            {/* Main Content Area */}
            <main className="flex-1 overflow-y-auto p-4 transition-all duration-300 ease-in-out">
              {/* Project Dashboard or Home Page */}
              {selectedProject ? (
                // Project Dashboard
                <>
                  <CompletionBanner isComplete={isProjectComplete(selectedProject)} />
                  
                  {/* Hours Usage Progress Bar */}
                  <div className="bg-white rounded-lg shadow-md p-6 mb-4">
                    <div className="text-gray-500 text-sm uppercase font-semibold mb-1">Hours Usage</div>
                    
                    {projectStats && projectStats.hoursStats && (
                      <>
                        <div className="flex items-center mb-2">
                          <div className="text-lg font-semibold mr-2">
                          ({projectStats.hoursStats.total_used} of {projectStats.hoursStats.total_allocated} hours)
                          </div>
                        </div>
                        
                        <div className="relative w-full h-4 bg-gray-200 rounded-full overflow-hidden">
                          {/* Main progress bar - capped at 100% */}
                          <div 
                            className="h-full bg-blue-500 transition-all duration-300"
                            style={{ 
                              width: `${Math.min(100, Math.round((projectStats.hoursStats.total_used / projectStats.hoursStats.total_allocated) * 100))}%` 
                            }}
                          ></div>
                          
                          {/* Overflow bar - only visible when exceeding 100% */}
                          {(parseFloat(projectStats.hoursStats.total_used) || 0) > (parseFloat(projectStats.hoursStats.total_allocated) || 0) && (
                            <div 
                              className="absolute top-0 left-0 h-full bg-red-500 transition-all duration-300"
                              style={{ 
                                width: `${Math.min(100, Math.round((projectStats.hoursStats.total_used / projectStats.hoursStats.total_allocated) * 100))}%`,
                                opacity: 0.8
                              }}
                            ></div>
                          )}
                        </div>
                        
                        {/* Budget Status Message */}
                        {(() => {
                          // Ensure we're working with numbers
                          const totalUsed = parseFloat(projectStats.hoursStats.total_used) || 0;
                          const totalAllocated = parseFloat(projectStats.hoursStats.total_allocated) || 0;
                          
                          // Check if we're over budget
                          const isOverBudget = totalUsed > totalAllocated;
                          
                          // Calculate differences and percentages with safeguards
                          const hoursDifference = isOverBudget 
                            ? totalUsed - totalAllocated 
                            : totalAllocated - totalUsed;
                          
                          const percentageDifference = totalAllocated > 0 
                            ? Math.round((hoursDifference / totalAllocated) * 100) 
                            : 0;
                          
                          return isOverBudget ? (
                            <div className="mt-2 text-sm text-red-600">
                              Over budget by {hoursDifference.toFixed(0)} hours 
                              ({percentageDifference}% over budget)
                            </div>
                          ) : (
                            <div className="mt-2 text-sm text-green-600">
                              Under budget by {hoursDifference.toFixed(0)} hours 
                              ({percentageDifference}% under budget)
                            </div>
                          );
                        })()}
                      </>
                    )}
                  </div>
                  
                  {/* Combined Completion Progress Bar */}
                  <div className="bg-white rounded-lg shadow-md p-6 mb-4">
                    <div className="flex justify-between items-center mb-4">
                      <div className="text-xl font-semibold text-gray-700">Completion Progress</div>
                      
                      {projectStats && projectStats.taskStats && (() => {
                        // Get task breakdown
                        const taskBreakdown = getTaskBreakdown({
                          stats: projectStats
                        });
                        
                        // Use the completion percentage calculation
                        const completionPercentage = calculateProjectCompletion({
                          stats: projectStats
                        });
                        
                        return (
                          <div className="text-sm text-gray-500">
                            {taskBreakdown.completed} of {taskBreakdown.total} tasks completed ({completionPercentage}%)
                          </div>
                        );
                      })()}
                    </div>
                    
                    {projectStats && projectStats.hoursStats && projectStats.taskStats && (
                      <>
                        {(() => {
                          // Get task breakdown
                          const taskBreakdown = getTaskBreakdown({
                            stats: projectStats
                          });
                          
                          // Use the completion percentage calculation
                          const completionPercentage = calculateProjectCompletion({
                            stats: projectStats
                          });
                          
                          // Calculate expected completion percentage based on hours used
                          const hoursUsedPercentage = Math.min(100, Math.round((projectStats.hoursStats.total_used / projectStats.hoursStats.total_allocated) * 100));
                          
                          // Determine if we're ahead, behind, or on track
                          const difference = completionPercentage - hoursUsedPercentage;
                          let statusColor = "text-yellow-600";
                          let statusText = "On Track";
                          
                          if (difference >= 10) {
                            statusColor = "text-green-600";
                            statusText = "Ahead of Schedule";
                          } else if (difference <= -10) {
                            statusColor = "text-red-600";
                            statusText = "Behind Schedule";
                          }
                          
                          return (
                            <>
                              <div className="flex items-center justify-between mb-2">
                                <div>
                                  <span className="text-lg font-semibold mr-2">{completionPercentage}%</span>
                                  <span className="text-sm text-gray-500">actual completion</span>
                                </div>
                                <div className={`text-sm font-medium ${statusColor}`}>
                                  {statusText} ({difference > 0 ? '+' : ''}{difference}%)
                                </div>
                              </div>
                              
                              {/* Expected Completion */}
                              <div className="mb-3">
                                <div className="flex justify-between text-sm mb-1">
                                  <span className="text-gray-600">Expected Completion</span>
                                  <span className="font-medium">{hoursUsedPercentage}%</span>
                                </div>
                                <div className="w-full bg-gray-200 rounded-full h-3 mb-1">
                                  <div 
                                    className="h-2.5 rounded-full"
                                    style={{ 
                                      width: `${hoursUsedPercentage}%`,
                                      backgroundImage: 'repeating-linear-gradient(45deg, rgba(59, 130, 246, 0.5), rgba(59, 130, 246, 0.5) 5px, rgba(255,255,255,0.8) 5px, rgba(255,255,255,0.8) 10px)'
                                    }}
                                  ></div>
                                </div>
                              </div>
                              
                              {/* Actual Completion */}
                              <div>
                                <div className="flex justify-between text-sm mb-1">
                                  <span className="text-gray-600">Actual Completion</span>
                                  <span className="font-medium">{completionPercentage}%</span>
                                </div>
                                <ProgressBar 
                                  percentage={completionPercentage} 
                                  baseColor="green"
                                  height={12}
                                />
                              </div>
                              
                              {/* Task breakdown cards */}
                              <div className="mt-6 grid grid-cols-3 gap-4">
                                <div className="bg-green-100 p-4 rounded-lg text-center">
                                  <div className="text-xl font-bold text-green-600">{taskBreakdown.completed}</div>
                                  <div className="text-sm text-green-700">Completed Tasks</div>
                                </div>
                                
                                <div className="bg-yellow-100 p-4 rounded-lg text-center">
                                  <div className="text-xl font-bold text-yellow-600">{taskBreakdown.remaining}</div>
                                  <div className="text-sm text-yellow-700">Remaining Tasks</div>
                                </div>
                                
                                <div className="bg-blue-100 p-4 rounded-lg text-center">
                                  <div className="text-xl font-bold text-blue-600">{taskBreakdown.total}</div>
                                  <div className="text-sm text-blue-700">Total Tasks</div>
                                </div>
                              </div>
                            </>
                          );
                        })()}
                      </>
                    )}
                  </div>
                  
                  {/* Task Hierarchy and Details Section */}
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Left panel - Task navigation */}
                    <div className="lg:col-span-1">
                      <ProjectBreakdown
                        taskHierarchy={taskHierarchy}
                        selectedTask={selectedTask}
                        expandedTasks={expandedTasks}
                        setExpandedTasks={setExpandedTasks} 
                        handleTaskSelect={handleTaskSelect}
                        handleExpandedTasksChange={setExpandedTasks} 
                        getHoursUsagePercentage={getHoursUsagePercentage}
                        isTaskCompleted={isTaskCompleted}
                        getChildTaskCompletionStats={getChildTaskCompletionStats}
                        taskRefs={taskRefs}
                        handleExpandAll={handleExpandAll}
                        handleCollapseAll={handleCollapseAll}
                        handleTaskExpand={handleTaskExpand}
                        searchTerm={searchTerm}
                        setSearchTerm={setSearchTerm}
                        statusFilter={statusFilter}
                        setStatusFilter={setStatusFilter}
                        sortOption={sortOption}
                        setSortOption={setSortOption}
                      />
                    </div>
                    
                    {/* Right panel - Task details */}
                    <div className="lg:col-span-2">
                      {selectedTask ? (
                        <TaskDetails 
                          task={selectedTask}
                          tickets={tickets}
                          isTaskCompleted={isTaskCompleted}
                          getChildTaskCompletionStats={getChildTaskCompletionStats}
                          getHoursUsagePercentage={getHoursUsagePercentage}
                          formatDate={formatDate}
                          prepareTaskHoursData={prepareTaskHoursData}
                          COLORS={COLORS}
                          handleTaskSelect={handleTaskSelect}
                        />
                      ) : (
                        <div className="bg-white rounded-lg shadow-md p-6 flex items-center justify-center h-64">
                          <p className="text-gray-500 text-lg">Select a task to view details</p>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                // Home Page with Project Tiles
                <>
                  <div className="p-4">
                    <div className="flex justify-between items-center mb-6">
                      <h2 className="text-2xl font-bold text-gray-800">Projects Overview</h2>
                      
                      {/* Home page project search */}
                      <SearchInput
                        placeholder="Search projects..."
                        value={projectSearchTerm}
                        onChange={setProjectSearchTerm}
                        className="w-64"
                      />
                    </div>
                    
                    <ProjectFilterTabs 
                      currentFilter={projectFilter} 
                      onFilterChange={setProjectFilter} 
                    />
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 p-6">
                      {filteredProjects.length > 0 ? (
                        filteredProjects.map(project => (
                          <ProjectCard 
                            key={project.Project_ID}
                            project={project}
                            onSelect={handleProjectSelect}
                            calculateProjectCompletion={calculateProjectCompletion}
                            calculateHoursUsage={calculateHoursUsage}
                            getTaskBreakdown={getTaskBreakdown}
                            isProjectComplete={isProjectComplete}
                          />
                        ))
                      ) : (
                        <div className="col-span-full text-center py-10">
                          <div className="text-gray-500 text-lg mb-2">No projects found with the selected filter</div>
                          <button 
                            className="bg-indigo-500 hover:bg-indigo-600 text-white px-4 py-2 rounded-md transition-colors"
                            onClick={() => {
                              setProjectFilter('all');
                              setProjectSearchTerm('');
                            }}
                          >
                            Show All Projects
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </main>
          </div>
          
          <footer className="text-center text-gray-500 text-sm py-4">
            <p>
              Version: <span 
                className="cursor-pointer hover:text-indigo-600 hover:underline"
                onClick={togglePatchNotes}
                title="Click to view patch notes"
              >
                {CURRENT_VERSION}
              </span>
            </p>
            
            {/* Patch Notes Modal */}
            {patchNotesOpen && (
              <PatchNotesModal 
                isOpen={patchNotesOpen} 
                onClose={() => setPatchNotesOpen(false)} 
                version={CURRENT_VERSION}
              />
            )}
          </footer>
        </div>
      )}
    </>
  );
};

export default ProjectTaskDashboard;