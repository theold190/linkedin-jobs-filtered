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
      const metadata = paragraphs.slice(2).map(({ text }) => text);
      const remote = metadata.some((text) => /\bremote\b/i.test(text));
      const location = metadata
        .flatMap((text) => text.split(/\s*[·•]\s*|\s+[–—-]\s+/))
        .map((part) => cleanText(
          part
            .replace(/\s*\((?:remote|hybrid|on[ -]?site)\)\s*/ig, " ")
            .replace(/\b(?:remote|hybrid|on[ -]?site)\b/ig, "")
            .replace(/^\s*(?:in|from)\s+/i, "")
            .replace(/^[, ]+|[, ]+$/g, "")
        ))
        .find((part) => part && !/^(?:promoted|easy apply|actively reviewing applicants|\d+\s+(?:minute|hour|day|week|month|year)s?\s+ago|\d+\+?\s+applicants?)$/i.test(part)) || "";
      const companyLogo = card.querySelector("img");

      if (!jobId || !title || seen.has(jobId)) {
        continue;
      }

      seen.add(jobId);
      jobs.push({
        title,
        company,
        location,
        remote,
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
        jobs.push({
          title,
          company: "Company not found",
          location: "",
          remote: false,
          url: url.href
        });
      }
    }

    return jobs;
  };

  const accumulatedJobs = new Map();
  const collectJobs = () => {
    for (const job of parseJobs()) {
      accumulatedJobs.set(job.url, job);
    }

    return [...accumulatedJobs.values()];
  };

  collectJobs();
  let updateTimer;
  let isLoadingMore = false;
  let stopLoadingRequested = false;

  const sendProgress = (batches, status) => {
    chrome.runtime.sendMessage({
      type: "JOB_LOADING_PROGRESS",
      jobsFound: accumulatedJobs.size,
      batches,
      status
    }, () => {
      void chrome.runtime.lastError;
    });
  };

  const findLoadMoreButton = (excludedCandidates = new Set()) => {
    const loadMoreNames = /^(see more jobs|show more jobs|load more jobs)(?:\s+\d+)?$/i;
    const nextName = /^(?:(?:view|go to)\s+)?next(?:\s+page)?$/i;
    const candidates = [...document.querySelectorAll('button, [role="button"], a')];
    const inspectedCandidates = candidates.map((candidate) => {
      const name = cleanText(
        candidate.getAttribute("aria-label") ||
        candidate.getAttribute("title") ||
        candidate.innerText ||
        candidate.textContent
      );
      const className = candidate.getAttribute("class") || "";
      const href = candidate.getAttribute("href") || "";
      const style = getComputedStyle(candidate);
      const isVisible = candidate.getClientRects().length > 0 &&
        style.visibility !== "hidden" &&
        style.display !== "none";
      const isDisabled = candidate.hasAttribute("disabled") ||
        candidate.getAttribute("aria-disabled") === "true";
      const isInPagination = Boolean(candidate.closest(
        'nav, [aria-label*="pagination" i], [class*="pagination" i]'
      ));
      const isLinkedInNextButton = /(?:pagination.*next|next.*pagination)/i.test(className) ||
        candidate.matches(
          "[data-test-pagination-page-btn='next'], [data-test-pagination-next]"
        );
      const linksToPageResults = /[?&](?:start|page)=\d+/i.test(href);
      const isNamedNext = nextName.test(name);
      const isNext = isLinkedInNextButton ||
        (isNamedNext && (isInPagination || linksToPageResults));
      const isSeeMore = loadMoreNames.test(name);

      return {
        candidate,
        name,
        className,
        isVisible,
        isDisabled,
        isNamedNext,
        isNext,
        isSeeMore
      };
    });
    const enabledCandidates = inspectedCandidates.filter(({ candidate, isVisible, isDisabled }) =>
      isVisible && !isDisabled && !excludedCandidates.has(candidate)
    );
    let nextPageButton = enabledCandidates.find(({ isNext }) => isNext);
    if (!nextPageButton) {
      const namedNextCandidates = enabledCandidates.filter(({ isNamedNext }) => isNamedNext);
      if (namedNextCandidates.length > 0) {
        nextPageButton = namedNextCandidates[0];
      }
    }

    if (nextPageButton) {
      return { button: nextPageButton.candidate, type: "next" };
    }

    const seeMoreButton = enabledCandidates.find(({ isSeeMore }) => isSeeMore);
    if (seeMoreButton) {
      return { button: seeMoreButton.candidate, type: "more" };
    }

    return undefined;
  };

  const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

  const waitUnlessStopped = async (milliseconds) => {
    const deadline = Date.now() + milliseconds;

    while (!stopLoadingRequested && Date.now() < deadline) {
      await delay(Math.min(250, deadline - Date.now()));
    }

    return !stopLoadingRequested;
  };

  const waitForAdditionalJobs = async (previousCount) => {
    const deadline = Date.now() + 10000;

    while (!stopLoadingRequested && Date.now() < deadline) {
      if (collectJobs().length > previousCount) {
        return true;
      }
      await delay(250);
    }

    return false;
  };

  const loadMoreJobs = async (nextPageDelaySeconds) => {
    const initialCount = collectJobs().length;
    const failedControls = new Set();
    let batches = 0;
    let reason = "completed";

    while (!stopLoadingRequested && batches < 20) {
      const control = findLoadMoreButton(failedControls);
      if (!control) {
        if (batches === 0) {
          reason = "no-control";
        }
        break;
      }

      if (control.type === "next") {
        if (nextPageDelaySeconds > 0) {
          sendProgress(
            batches,
            `Waiting ${nextPageDelaySeconds} seconds before loading the next page...`
          );
          await waitUnlessStopped(nextPageDelaySeconds * 1000);
        }
        if (stopLoadingRequested) {
          break;
        }
      }

      const button = control.button;
      const previousCount = collectJobs().length;
      button.scrollIntoView({ block: "center" });
      sendProgress(batches);
      button.click();
      batches += 1;
      sendProgress(batches);

      if (!await waitForAdditionalJobs(previousCount)) {
        if (!stopLoadingRequested) {
          failedControls.add(button);
          if (findLoadMoreButton(failedControls)) {
            continue;
          }
          reason = "no-progress";
        }
        break;
      }
      failedControls.clear();
      sendProgress(batches);
    }

    if (stopLoadingRequested) {
      reason = "stopped";
    } else if (batches === 20 && findLoadMoreButton()) {
      reason = "limit";
    }

    return {
      jobs: collectJobs(),
      batches,
      jobsAdded: accumulatedJobs.size - initialCount,
      reason
    };
  };

  const observer = new MutationObserver(() => {
    clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      collectJobs();
    }, 150);
  });

  observer.observe(document.documentElement, { childList: true, subtree: true });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === "GET_JOBS") {
      sendResponse({ jobs: collectJobs(), pageTitle: document.title });
      return;
    }

    if (message?.type === "STOP_LOADING_JOBS") {
      stopLoadingRequested = true;
      sendResponse({ ok: true });
      return;
    }

    if (message?.type === "LOAD_MORE_JOBS") {
      if (isLoadingMore) {
        sendResponse({ error: "Loading is already in progress." });
        return;
      }

      isLoadingMore = true;
      stopLoadingRequested = false;
      const requestedDelay = Number(message.nextPageDelaySeconds);
      const nextPageDelaySeconds = Number.isInteger(requestedDelay) &&
        requestedDelay >= 0 &&
        requestedDelay <= 60
        ? requestedDelay
        : 5;
      loadMoreJobs(nextPageDelaySeconds).then((result) => {
        isLoadingMore = false;
        sendResponse(result);
      }, (error) => {
        isLoadingMore = false;
        sendResponse({ error: error instanceof Error ? error.message : "Could not load more jobs." });
      });
      return true;
    }
  });
})();