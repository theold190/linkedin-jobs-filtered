const statusElement = document.querySelector("#status");
const countElement = document.querySelector("#count");
const groupsElement = document.querySelector("#groups");
const sourceElement = document.querySelector("#source");
const expandAllButton = document.querySelector("#expand-all");
const collapseAllButton = document.querySelector("#collapse-all");
const groupByElement = document.querySelector("#group-by");
const optionsButton = document.querySelector("#options");
const loadMoreButton = document.querySelector("#load-more");
const stopLoadingButton = document.querySelector("#stop-loading");
const DEFAULT_EXCLUDED_COMPANIES = [];
const DEFAULT_NEXT_PAGE_DELAY_SECONDS = 5;
const DEFAULT_GROUP_BY = "company";
const MAX_NEXT_PAGE_DELAY_SECONDS = 60;
let activeTabId;
let excludedCompanyNames = [];
let nextPageDelaySeconds = DEFAULT_NEXT_PAGE_DELAY_SECONDS;
let currentJobs = [];
let currentGroupBy = groupByElement.value;

chrome.runtime.onMessage.addListener((message, sender) => {
  if (
    message?.type === "JOB_LOADING_PROGRESS" &&
    sender.tab?.id === activeTabId
  ) {
    statusElement.textContent = message.status ||
      `Loading more jobs... ${message.jobsFound} unique jobs found across ${message.batches} ${message.batches === 1 ? "batch" : "batches"}.`;
  }
});

const updateTreeViewState = () => {
  const groups = [...groupsElement.querySelectorAll("details")];
  const allExpanded = groups.length > 0 && groups.every((group) => group.open);
  const allCollapsed = groups.length > 0 && groups.every((group) => !group.open);
  expandAllButton.setAttribute("aria-pressed", String(allExpanded));
  collapseAllButton.setAttribute("aria-pressed", String(allCollapsed));
};

updateTreeViewState();

const setTreeExpanded = (expanded) => {
  for (const group of groupsElement.querySelectorAll("details")) {
    group.open = expanded;
  }

  updateTreeViewState();
};

expandAllButton.addEventListener("click", () => setTreeExpanded(true));
collapseAllButton.addEventListener("click", () => setTreeExpanded(false));
optionsButton.addEventListener("click", () => chrome.runtime.openOptionsPage());
groupByElement.addEventListener("change", () => {
  currentGroupBy = groupByElement.value === "location" ? "location" : "company";
  showJobs(currentJobs, excludedCompanyNames);
});

const setLoadingState = (loading) => {
  loadMoreButton.disabled = loading || !activeTabId;
  stopLoadingButton.hidden = !loading;
  stopLoadingButton.disabled = false;
  stopLoadingButton.textContent = "Stop loading";
  loadMoreButton.textContent = loading ? "Loading jobs..." : "Load more jobs";
};

loadMoreButton.addEventListener("click", () => {
  if (!activeTabId) {
    return;
  }

  setLoadingState(true);
  statusElement.textContent = "Loading more jobs from LinkedIn...";
  chrome.tabs.sendMessage(activeTabId, {
    type: "LOAD_MORE_JOBS",
    nextPageDelaySeconds
  }, (response) => {
    if (chrome.runtime.lastError || !response) {
      setLoadingState(false);
      statusElement.textContent = "Could not load more jobs. Reload the LinkedIn page and try again.";
      return;
    }
    if (response.error) {
      setLoadingState(false);
      statusElement.textContent = response.error;
      return;
    }

    showJobs(response.jobs, excludedCompanyNames);
    setLoadingState(false);
    if (response.reason === "stopped") {
      statusElement.textContent = `Stopped after loading ${response.jobsAdded} additional ${response.jobsAdded === 1 ? "job" : "jobs"}.`;
    } else if (response.reason === "limit") {
      statusElement.textContent = `Stopped at the 20-batch safety limit. Loaded ${response.jobsAdded} additional ${response.jobsAdded === 1 ? "job" : "jobs"}.`;
    } else if (response.reason === "no-progress") {
      statusElement.textContent = "LinkedIn did not show any additional jobs after the load request.";
    } else if (response.reason === "no-control") {
      statusElement.textContent = "No more jobs found. LinkedIn's load-more control was not available.";
    } else {
      statusElement.textContent = `Loaded ${response.jobsAdded} additional ${response.jobsAdded === 1 ? "job" : "jobs"} in ${response.batches} ${response.batches === 1 ? "batch" : "batches"}.`;
    }
  });
});

stopLoadingButton.addEventListener("click", () => {
  if (!activeTabId) {
    return;
  }

  stopLoadingButton.disabled = true;
  stopLoadingButton.textContent = "Stopping...";
  chrome.tabs.sendMessage(activeTabId, { type: "STOP_LOADING_JOBS" }, () => {
    void chrome.runtime.lastError;
  });
});

const showJobs = (jobs, excludedCompanyNames) => {
  currentJobs = jobs;
  const excludedCompanies = new Set(excludedCompanyNames.map((company) => company.trim().toLocaleLowerCase()));
  const visibleJobs = jobs.filter((job) =>
    !excludedCompanies.has((job.company || "Company not found").trim().toLocaleLowerCase())
  );
  const groups = new Map();

  for (const job of visibleJobs) {
    const company = job.company || "Company not found";
    const name = currentGroupBy === "location"
      ? job.location || (job.remote ? "Remote (location not listed)" : "Location not listed")
      : company;
    const groupData = groups.get(name) || { jobs: [], logo: "" };
    groupData.jobs.push(job);
    groupData.logo ||= job.companyLogo || "";
    groups.set(name, groupData);
  }

  const collator = new Intl.Collator(undefined, { sensitivity: "base" });
  const sortedGroups = [...groups.entries()].sort(([first], [second]) => collator.compare(first, second));
  const visibleJobCount = visibleJobs.length;
  const groupType = currentGroupBy === "location" ? "location" : "company";
  const pluralGroupType = groupType === "location" ? "locations" : "companies";
  countElement.textContent = String(sortedGroups.length);
  countElement.setAttribute("aria-label", `Number of ${groupType === "location" ? "locations" : "companies"}`);
  groupsElement.replaceChildren();

  for (const [name, groupData] of sortedGroups) {
    const groupItem = document.createElement("li");
    groupItem.className = "group-node";

    const group = document.createElement("details");
    group.className = "job-group";
    group.open = false;
    group.addEventListener("toggle", updateTreeViewState);

    const entry = document.createElement("summary");
    entry.className = "group-entry";

    const identity = document.createElement("span");
    identity.className = "group-identity";

    if (currentGroupBy === "company") {
      const logoSlot = document.createElement("span");
      logoSlot.className = "group-logo-slot";

      const companyLogo = document.createElement("img");
      companyLogo.className = "group-logo";
      companyLogo.alt = "";

      if (groupData.logo) {
        companyLogo.src = groupData.logo;
        companyLogo.addEventListener("error", () => {
          companyLogo.hidden = true;
        }, { once: true });
      }
      logoSlot.append(companyLogo);
      identity.append(logoSlot);
    }

    const groupName = document.createElement("span");
    groupName.className = "group-name";
    groupName.textContent = name;
    identity.append(groupName);

    const jobCount = document.createElement("span");
    jobCount.className = "group-job-count";
    jobCount.textContent = String(groupData.jobs.length);
    jobCount.setAttribute("aria-label", `${groupData.jobs.length} ${groupData.jobs.length === 1 ? "job" : "jobs"}`);
    entry.append(identity, jobCount);

    const jobList = document.createElement("ul");
    jobList.className = "group-job-list";

    const jobsInGroup = currentGroupBy === "location"
      ? [...groupData.jobs].sort((first, second) =>
        collator.compare(first.company || "Company not found", second.company || "Company not found") ||
        collator.compare(first.title, second.title)
      )
      : groupData.jobs;
    for (const job of jobsInGroup) {
      const jobItem = document.createElement("li");
      const jobDetails = document.createElement("div");
      jobDetails.className = "job-details";
      const jobLink = document.createElement("a");
      jobLink.href = job.url;
      jobLink.target = "_blank";
      jobLink.rel = "noreferrer";
      jobLink.textContent = job.title;
      jobDetails.append(jobLink);

      const jobMetadata = document.createElement("div");
      jobMetadata.className = "job-metadata";
      if (currentGroupBy === "location") {
        const companyName = document.createElement("span");
        companyName.className = "job-company";
        companyName.textContent = job.company || "Company not found";
        jobMetadata.append(companyName);
      } else if (job.location) {
        const locationName = document.createElement("span");
        locationName.className = "job-location";
        locationName.textContent = job.location;
        jobMetadata.append(locationName);
      }
      if (job.remote) {
        const remoteLabel = document.createElement("span");
        remoteLabel.className = "remote-badge";
        remoteLabel.textContent = "Remote";
        jobMetadata.append(remoteLabel);
      }
      if (jobMetadata.childElementCount > 0) {
        jobDetails.append(jobMetadata);
      }
      jobItem.append(jobDetails);
      jobList.append(jobItem);
    }

    group.append(entry, jobList);
    groupItem.append(group);
    groupsElement.append(groupItem);
  }

  updateTreeViewState();

  statusElement.textContent = visibleJobCount
    ? `${visibleJobCount} ${visibleJobCount === 1 ? "job" : "jobs"} across ${sortedGroups.length} ${sortedGroups.length === 1 ? groupType : pluralGroupType}.`
    : jobs.length
      ? "All jobs are hidden by the exclusion list."
      : "No job listings found on this page.";
  sourceElement.replaceChildren();
  const ignoredLabel = document.createElement("span");
  ignoredLabel.textContent = `Ignored: ${excludedCompanyNames.join(", ") || "none"}`;
  sourceElement.append(ignoredLabel);
};

const isSupportedPage = (url) => {
  try {
    const parsedUrl = new URL(url);
    return parsedUrl.protocol === "file:" ||
      (parsedUrl.hostname.endsWith("linkedin.com") && parsedUrl.pathname.startsWith("/jobs/"));
  } catch {
    return false;
  }
};

chrome.storage.sync.get({
  excludedCompanies: DEFAULT_EXCLUDED_COMPANIES,
  nextPageDelaySeconds: DEFAULT_NEXT_PAGE_DELAY_SECONDS,
  defaultGroupBy: DEFAULT_GROUP_BY
}, (settings) => {
  if (chrome.runtime.lastError) {
    statusElement.textContent = "Could not load excluded companies.";
    return;
  }
  excludedCompanyNames = settings.excludedCompanies;
  const storedDelay = Number(settings.nextPageDelaySeconds);
  nextPageDelaySeconds = Number.isInteger(storedDelay) &&
    storedDelay >= 0 &&
    storedDelay <= MAX_NEXT_PAGE_DELAY_SECONDS
    ? storedDelay
    : DEFAULT_NEXT_PAGE_DELAY_SECONDS;
  currentGroupBy = settings.defaultGroupBy === "location" ? "location" : DEFAULT_GROUP_BY;
  groupByElement.value = currentGroupBy;

  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (!tab?.id || !isSupportedPage(tab.url)) {
      statusElement.textContent = "Open a LinkedIn Jobs page to see its listings.";
      return;
    }
    activeTabId = tab.id;

    chrome.tabs.sendMessage(tab.id, { type: "GET_JOBS" }, (response) => {
      if (chrome.runtime.lastError || !response) {
        statusElement.textContent = "Allow this extension on the page, then reload it.";
        activeTabId = undefined;
        return;
      }

      showJobs(response.jobs, excludedCompanyNames);
      const isLinkedInJobsPage = new URL(tab.url).hostname.endsWith("linkedin.com") &&
        new URL(tab.url).pathname.startsWith("/jobs/");
      loadMoreButton.disabled = !isLinkedInJobsPage;
    });
  });
});