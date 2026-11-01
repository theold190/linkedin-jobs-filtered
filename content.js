(() => {
  const cleanText = (value) => (value || "").replace(/\s+/g, " ").trim();

  const parseJobs = () => {
    const jobs = [];
    const seen = new Set();
    const cards = document.querySelectorAll('[componentkey^="job-card-component-ref-"][role="button"]');

    for (const card of cards) {
      const jobId = card.getAttribute("componentkey")?.match(/job-card-component-ref-(\d+)/)?.[1];
      const paragraphs = [...card.querySelectorAll("p")]
        .map((paragraph) => ({
          paragraph,
          text: cleanText(paragraph.innerText || paragraph.textContent)
        }))
        .filter(({ text }) => text);
      const titleParagraph = paragraphs[0]?.paragraph;
      const titleText = titleParagraph?.querySelector(':scope > span[aria-hidden="true"]');
      const title = cleanText(titleText?.innerText || titleText?.textContent || paragraphs[0]?.text)
        .replace(/\s+\(Verified job\)$/i, "");
      const company = paragraphs[1]?.text || "Company not found";
      const companyLogo = card.querySelector("img");

      if (!jobId || !title || seen.has(jobId)) {
        continue;
      }

      seen.add(jobId);
      jobs.push({
        title,
        company,
        companyLogo: companyLogo?.currentSrc || companyLogo?.src || "",
        url: `https://www.linkedin.com/jobs/view/${jobId}/`
      });
    }

    if (jobs.length === 0) {
      for (const link of document.querySelectorAll('a[href*="/jobs/view/"]')) {
        const title = cleanText(link.innerText || link.textContent);
        const url = new URL(link.href, location.href);
        const jobId = url.pathname.match(/\/jobs\/view\/(\d+)/)?.[1];

        if (!title || !jobId || seen.has(jobId)) {
          continue;
        }

        seen.add(jobId);
        jobs.push({ title, company: "Company not found", url: url.href });
      }
    }

    return jobs;
  };

  let jobs = parseJobs();
  let updateTimer;

  const observer = new MutationObserver(() => {
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      jobs = parseJobs();
    }, 150);
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_JOBS") {
      jobs = parseJobs();
      sendResponse({ jobs, pageTitle: document.title });
    }
  });
})();