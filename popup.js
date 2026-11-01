const statusElement = document.querySelector("#status");
const countElement = document.querySelector("#count");
const companiesElement = document.querySelector("#companies");
const sourceElement = document.querySelector("#source");
const expandAllButton = document.querySelector("#expand-all");
const collapseAllButton = document.querySelector("#collapse-all");
const optionsButton = document.querySelector("#options");
const DEFAULT_EXCLUDED_COMPANIES = [];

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

chrome.storage.sync.get({ excludedCompanies: DEFAULT_EXCLUDED_COMPANIES }, (settings) => {
  if (chrome.runtime.lastError) {
    statusElement.textContent = "Could not load excluded companies.";
    return;
  }

  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    if (!tab?.id || !isSupportedPage(tab.url)) {
      statusElement.textContent = "Open a LinkedIn Jobs page to see its listings.";
      return;
    }

    chrome.tabs.sendMessage(tab.id, { type: "GET_JOBS" }, (response) => {
      if (chrome.runtime.lastError || !response) {
        statusElement.textContent = "Allow this extension on the page, then reload it.";
        return;
      }

      showJobs(response.jobs, settings.excludedCompanies);
    });
  });
});