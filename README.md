# LinkedIn Job List

A small Chrome Manifest V3 extension that reads visible job cards from the LinkedIn Jobs page in the active tab and shows an alphabetized tree of jobs grouped by company or location. Expand or collapse a group to see its job titles; each title links to its LinkedIn posting. Company groups show each company's logo when available. Job location and remote availability are shown when LinkedIn provides them. It observes page updates so listings loaded later by LinkedIn are picked up too. Job listing data stays in the page and popup and is not sent to a server; excluded-company preferences are stored with Chrome sync.

To manage hidden companies, the next-page wait time, and the popup's default grouping, open the extension's **Options** page from its details in `chrome://extensions`, or select **Extension options** in the popup. Enter one company name per line and save. Matching ignores capitalization and surrounding whitespace; these preferences are synced through Chrome storage. The next-page delay is configurable from 0 to 60 seconds (default: 5); 0 disables it. Company is the default grouping unless changed in Options. **Restore defaults** resets the excluded list, delay, and grouping choice, which you can then save.

Use the **Group by** selector in the popup to switch between company and location groups. Location groups list jobs alphabetically by company, keeping each company's jobs together. Jobs without a detected location are grouped under **Location not listed** (or **Remote (location not listed)** when marked remote).

On a LinkedIn Jobs page, select **Load more jobs** in the popup to click LinkedIn's visible next-page control, or “See more jobs” when no next-page control is available, and collect subsequent results. It waits for the configured delay before each next-page click and loads up to 20 batches per run; select **Stop loading** to stop sooner. Results are deduplicated and accumulated even if LinkedIn removes earlier cards from the page. LinkedIn may change its controls, so loading can stop when no supported control or new results are detected.

This extension was vibe-coded using GitHub Copilot.

## Install

1. Open `chrome://extensions` in Chrome and turn on **Developer mode**.
2. Select **Load unpacked** and choose this `extension` folder.
3. Open a LinkedIn Jobs search-results page. Click the extension icon to view the parsed list.

## Try the saved example

In the extension details in `chrome://extensions`, enable **Allow access to file URLs**. Open the HTML file in `WebPageExample` in Chrome, then click the extension icon. The included page contains the Company posting used to check the parser.

The parser reads LinkedIn's search-result cards for titles, company names, locations, remote availability, and job IDs. On detail-only pages without result cards, it falls back to the visible `/jobs/view/` link.

## Pre-publish audit

Run `python3 check_release.py` from this folder before packaging. The checker scans text/source files for common credential patterns without printing matched values, validates JSON and the Manifest V3 version, checks local asset references, runs JavaScript syntax checks when Node.js is installed, and warns about powerful permissions, external scripts, unsafe CSP directives, and likely sensitive release artifacts. You can scan another extension folder with `python3 check_release.py --root /path/to/extension`.

This is a lightweight local check, not a guarantee that a release is secure. The current `file:///*` match exists for testing the saved local example and is reported as a warning; remove it from `content_scripts.matches` before publishing if local-file support is not required. Also review requested permissions and host access, test the packaged extension in a clean Chrome profile, inspect the final ZIP for personal data and development fixtures, review third-party dependency licenses if dependencies are added, and provide an accurate privacy policy/store disclosure for any data the extension handles.