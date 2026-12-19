# People-Mint website — CV submission repair starter

## Root cause found
The original candidate form validates the fields and CV in the browser, then immediately sets `cSent: true`. It does not send the form data or attached file to any server, email service, storage service, or API. That is why the success message appears even though People-Mint receives no CV.

## Important deployment requirement
GitHub Pages is static hosting. It cannot receive, store, or email uploaded CV files by itself. This package therefore includes a client-side POST integration, but **the form is not operational until the company creates a file-upload-capable form endpoint and adds its URL to `config.js`.**

1. Create/configure an account with a form backend that explicitly supports file uploads and email notifications (for example Formspree; verify its current plan limits and attachment settings).
2. Configure the destination mailbox controlled by People-Mint and test its email verification/activation steps.
3. Copy the endpoint URL into `config.js` as `CV_FORM_ENDPOINT`.
4. Test with a dummy CV and confirm the actual attachment arrives in the intended mailbox. A browser success message alone is not sufficient.
5. Only then publish the site.

The site files were reconstructed from the supplied bundled HTML. Existing layout styles are in `styles.css`; image/font/runtime assets are in `assets/`.

## GitHub Pages
Upload the contents of this folder to the repository root (so `index.html` is at the root), enable GitHub Pages from the intended branch/folder, and wait for deployment.

## Security and privacy
CVs contain personal information. Use a company-controlled backend/mailbox, restrict access, define a retention/deletion process, and do not expose secret API keys in frontend JavaScript. Do not commit submitted CVs to GitHub.
