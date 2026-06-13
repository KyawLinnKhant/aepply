# Æpply

**Æ = Apply × Evaluate.** Apply direct (not just Easy Apply) and evaluate your fit — privately, on your own machine.

Select a job title + company anywhere (e.g. **"Design Engineer at Dyson"**), right-click → **Find this job**, and the extension opens the exact posting on the company's own career portal.

## How it resolves the job

1. **Parse** the selection into `title` + `company` (handles `at`, `@`, `-`, `,`, `|`).
2. **Known company** (in `companies.json` or your Settings) → jump straight to its career portal, searching for the title.
3. **Unknown company** → open a Google search biased toward ATS domains (Workday, Greenhouse, Lever, Ashby, …). The top result is the exact post.

> Why search instead of always going direct? Workday/Greenhouse tenant URLs aren't guessable from a company name. Search lands you on the exact JD for *any* company without maintaining a giant list. Add your target companies in Settings to upgrade them to a direct jump.

## Install (developer mode)

1. Go to `chrome://extensions`
2. Toggle **Developer mode** (top right)
3. Click **Load unpacked** → select this folder
4. Select text like `Design Engineer at Dyson` on any page → right-click → **Find this job**

## Add your companies

Extension → Details → **Extension options**. Paste JSON like:

```json
{
  "dyson": { "name": "Dyson", "searchUrl": "https://careers.dyson.com/en-gb/job-search/?search={q}" }
}
```

`{q}` is replaced with the job title. Verify each portal URL by visiting it once.

## Test

```bash
node test.mjs
```
