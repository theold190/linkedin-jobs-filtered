const DEFAULT_EXCLUDED_COMPANIES = [];
const form = document.querySelector("#exclusions-form");
const companiesInput = document.querySelector("#excluded-companies");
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

chrome.storage.sync.get({ excludedCompanies: DEFAULT_EXCLUDED_COMPANIES }, (settings) => {
  if (chrome.runtime.lastError) {
    statusElement.textContent = "Could not load saved exclusions.";
    return;
  }
  setCompanies(settings.excludedCompanies);
});

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const excludedCompanies = readCompanies();
  chrome.storage.sync.set({ excludedCompanies }, () => {
    if (chrome.runtime.lastError) {
      statusElement.textContent = "Could not save exclusions.";
      return;
    }
    setCompanies(excludedCompanies);
    statusElement.textContent = "Exclusions saved.";
  });
});

resetButton.addEventListener("click", () => {
  setCompanies(DEFAULT_EXCLUDED_COMPANIES);
  statusElement.textContent = "Defaults restored. Save to apply them.";
});
