# internship-playbook

Static site for internship-playbook.com. Page templates live in `internship-playbook-webflow/` and content lives in CSV exports in `cms-data/`. `build.js` combines them into `dist/`.

## Editing content

Module lesson text is the `Lesson` column (HTML) of `cms-data/Modules.csv`. Inside that CSV, double quotes in the HTML must be escaped as `""`.

## Build and preview locally

```sh
npm install        # first time only
npm run build      # generates dist/
npm run serve      # serves dist/ at http://localhost:3000
```

Module pages are at `http://localhost:3000/modules/<slug>`. Stop the server with Ctrl+C.

## Deploy

```sh
./deploy.sh
```

`deploy.sh` runs `node build.js` itself, so you don't need to build first. It then syncs `dist/` to the S3 bucket `internship-playbook.com`, and makes sure the ACM certificate, CloudFront distribution and Route 53 record exist.

Requirements:
- `jq` and the AWS CLI (`brew install jq awscli`)
- An AWS CLI profile named `internship-playbook-account` (see `PROFILE` in `deploy.sh`)

Notes:
- The sync uses `--delete`, so anything in the bucket that isn't in `dist/` is removed.
- HTML files are uploaded with `no-cache`, and other files with a one-hour cache. Changes should show up right away, but if a page looks stale, invalidate the CloudFront distribution.

## Typical update

1. Edit `cms-data/*.csv` or the templates.
2. `npm run build && npm run serve` and check the change.
3. Commit and push to `main`.
4. `./deploy.sh`
