const DEFAULT_EXCLUDED_COMPANIES = [];
const DEFAULT_NEXT_PAGE_DELAY_SECONDS = 5;
const DEFAULT_GROUP_BY = "company";
const MAX_NEXT_PAGE_DELAY_SECONDS = 60;
const form = document.querySelector("#exclusions-form");
const companiesInput = document.querySelector("#excluded-companies");
const nextPageDelayInput = document.querySelector("#next-page-delay");
const defaultGroupByInput = document.querySelector("#default-group-by");
const statusElement = document.querySelector("#status");
const resetButton = document.querySelector("#reset");

const setCompanies = (companies) => {
  companiesInput.value = companies.join("\n");
};

const readCompanies = () => {
  const names = companiesInput.value
    .split(/\r?\n/)
    .map((company) => company.trim())
    .filter(Boolean);
  const seen = new Set();
  return names.filter((company) => {
    const normalized = company.toLocaleLowerCase();
    if (seen.has(normalized)) {
      return false;
    }
    seen.add(normalized);
    return true;
  });
};

chrome.storage.sync.get({
  excludedCompanies: DEFAULT_EXCLUDED_COMPANIES,
  nextPageDelaySeconds: DEFAULT_NEXT_PAGE_DELAY_SECONDS,
  defaultGroupBy: DEFAULT_GROUP_BY
}, (settings) => {
  if (chrome.runtime.lastError) {
    statusElement.textContent = "Could not load saved options.";
    return;
  }
  setCompanies(settings.excludedCompanies);
  const storedDelay = settings.nextPageDelaySeconds;
  const delaySeconds = Number.isInteger(storedDelay) &&
    storedDelay >= 0 &&
    storedDelay <= MAX_NEXT_PAGE_DELAY_SECONDS
    ? storedDelay
    : DEFAULT_NEXT_PAGE_DELAY_SECONDS;
  nextPageDelayInput.value = String(delaySeconds);
  defaultGroupByInput.value = settings.defaultGroupBy === "location" ? "location" : DEFAULT_GROUP_BY;
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const delayText = nextPageDelayInput.value.trim();
  const nextPageDelaySeconds = Number(delayText);
  if (
    !delayText ||
    !Number.isInteger(nextPageDelaySeconds) ||
    nextPageDelaySeconds < 0 ||
    nextPageDelaySeconds > MAX_NEXT_PAGE_DELAY_SECONDS
  ) {
    statusElement.textContent = `Wait time must be a whole number from 0 to ${MAX_NEXT_PAGE_DELAY_SECONDS} seconds.`;
    nextPageDelayInput.focus();
    return;
  }

  const defaultGroupBy = defaultGroupByInput.value;
  if (defaultGroupBy !== "company" && defaultGroupBy !== "location") {
    statusElement.textContent = "Choose Company or Location as the default grouping.";
    defaultGroupByInput.focus();
    return;
  }

  const excludedCompanies = readCompanies();
  chrome.storage.sync.set({ excludedCompanies, nextPageDelaySeconds, defaultGroupBy }, () => {
    if (chrome.runtime.lastError) {
      statusElement.textContent = "Could not save options.";
      return;
    }
    setCompanies(excludedCompanies);
    statusElement.textContent = "Options saved.";
  });
});

resetButton.addEventListener("click", () => {
  setCompanies(DEFAULT_EXCLUDED_COMPANIES);
  nextPageDelayInput.value = String(DEFAULT_NEXT_PAGE_DELAY_SECONDS);
  defaultGroupByInput.value = DEFAULT_GROUP_BY;
  statusElement.textContent = "Defaults restored. Save to apply them.";
});
