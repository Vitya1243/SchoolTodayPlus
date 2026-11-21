# SchoolToday+

**An unofficial School Today client for students.** SchoolToday+ is an installable web app for school schedules, homework, attendance and grades. It also supports personal lessons, homework checklists, course materials and customizable light and dark themes.

[Open the app](https://vtoday.vkre.workers.dev/) · [Product website](https://schooltodayplus.vkre.workers.dev/) · [Ukrainian README and screenshots](README.md)

SchoolToday+ is an independent project. A School Today student account is required. The school and the account determine which data and actions are available.

## Run locally

Install Node.js 22 or newer. On Linux or macOS, run these commands from the repository in Bash.

```sh
npm ci
export VTODAY_ENCRYPTION_KEY="$(openssl rand -base64 32)"
npm start
```

Open <http://127.0.0.1:4317/> and sign in through the browser. Keep the encryption key in a secure place and reuse it across restarts if you want to preserve local data. Run `npm test` and `npm run cloud:test` for offline checks with synthetic data. The [Ukrainian README](README.md#запуск-із-коду) includes Cloudflare deployment instructions.

The app source is [MIT-licensed](LICENSE). To report a vulnerability, see the [security policy](SECURITY.md).
