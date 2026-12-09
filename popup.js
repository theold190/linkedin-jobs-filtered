const statusElement = document.querySelector("#status");
const countElement = document.querySelector("#count");
const companiesElement = document.querySelector("#companies");
const sourceElement = document.querySelector("#source");
const expandAllButton = document.querySelector("#expand-all");
const collapseAllButton = document.querySelector("#collapse-all");
const optionsButton = document.querySelector("#options");
const loadMoreButton = document.querySelector("#load-more");
const stopLoadingButton = document.querySelector("#stop-loading");
const DEFAULT_EXCLUDED_COMPANIES = [];
const DEFAULT_NEXT_PAGE_DELAY_SECONDS = 5;
const MAX_NEXT_PAGE_DELAY_SECONDS = 60;
let activeTabId;
let excludedCompanyNames = [];
let nextPageDelaySeconds = DEFAULT_NEXT_PAGE_DELAY_SECONDS;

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
  const groups = [...companiesElement.querySelectorAll("details")];
  const allExpanded = groups.length > 0 && groups.every((group) => group.open);
  const allCollapsed = groups.length > 0 && groups.every((group) => !group.open);
  expandAllButton.setAttribute("aria-pressed", String(allExpanded));
  collapseAllButton.setAttribute("aria-pressed", String(allCollapsed));
};

updateTreeViewState();

const setTreeExpanded = (expanded) => {
  for (const group of companiesElement.querySelectorAll("details")) {
    group.open = expanded;
  }

  updateTreeViewState();
};

expandAllButton.addEventListener("click", () => setTreeExpanded(true));
collapseAllButton.addEventListener("click", () => setTreeExpanded(false));
optionsButton.addEventListener("click", () => chrome.runtime.openOptionsPage());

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
  const companies = new Map();

  for (const job of jobs) {
    const company = job.company || "Company not found";
    const companyData = companies.get(company) || { jobs: [], logo: "" };
    companyData.jobs.push(job);
    companyData.logo ||= job.companyLogo || "";
    companies.set(company, companyData);
  }

  const collator = new Intl.Collator(undefined, { sensitivity: "base" });
  const excludedCompanies = new Set(excludedCompanyNames.map((company) => company.trim().toLocaleLowerCase()));
  const sortedCompanies = [...companies.entries()]
    .filter(([company]) => !excludedCompanies.has(company.trim().toLocaleLowerCase()))
    .sort(([first], [second]) => collator.compare(first, second));
  const visibleJobCount = sortedCompanies.reduce((count, [, companyData]) => count + companyData.jobs.length, 0);
  countElement.textContent = String(sortedCompanies.length);
  companiesElement.replaceChildren();

  for (const [company, companyData] of sortedCompanies) {
    const companyItem = document.createElement("li");
    companyItem.className = "company-node";

    const group = document.createElement("details");
    group.className = "company-group";
    group.open = false;
    group.addEventListener("toggle", updateTreeViewState);

    const entry = document.createElement("summary");
    entry.className = "company-entry";

    const identity = document.createElement("span");
    identity.className = "company-identity";

    const logoSlot = document.createElement("span");
    logoSlot.className = "company-logo-slot";

    const companyLogo = document.createElement("img");
    companyLogo.className = "company-logo";
    companyLogo.alt = "";

    if (companyData.logo) {
      companyLogo.src = companyData.logo;
      companyLogo.addEventListener("error", () => {
        companyLogo.hidden = true;
      }, { once: true });
    }
    logoSlot.append(companyLogo);
    identity.append(logoSlot);

    const companyName = document.createElement("span");
    companyName.className = "company-name";
    companyName.textContent = company;
    identity.append(companyName);

    const jobCount = document.createElement("span");
    jobCount.className = "company-job-count";
    jobCount.textContent = String(companyData.jobs.length);
    jobCount.setAttribute("aria-label", `${companyData.jobs.length} ${companyData.jobs.length === 1 ? "job" : "jobs"}`);
    entry.append(identity, jobCount);

    const jobList = document.createElement("ul");
    jobList.className = "company-job-list";

    for (const job of companyData.jobs) {
      const jobItem = document.createElement("li");
      const jobLink = document.createElement("a");
      jobLink.href = job.url;
      jobLink.target = "_blank";
      jobLink.rel = "noreferrer";
      jobLink.textContent = job.title;
      jobItem.append(jobLink);
      jobList.append(jobItem);
    }

    group.append(entry, jobList);
    companyItem.append(group);
    companiesElement.append(companyItem);
  }

  updateTreeViewState();

  statusElement.textContent = visibleJobCount
    ? `${visibleJobCount} ${visibleJobCount === 1 ? "job" : "jobs"} across ${sortedCompanies.length} ${sortedCompanies.length === 1 ? "company" : "companies"}.`
    : companies.size
      ? "All companies are hidden by the exclusion list."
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
  nextPageDelaySeconds: DEFAULT_NEXT_PAGE_DELAY_SECONDS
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