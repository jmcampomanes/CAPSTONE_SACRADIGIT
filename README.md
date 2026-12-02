# SacraDigit

Parish management system for Our Lady of Fatima Parish (Diocese of Cubao): sacramental records, certificate requests, services, donations, and Mass schedules, with portals for the Head Admin and Secretary, the IT team, the Media team, and parishioners.

- Folder guide and where to edit things: [STRUCTURE.md](STRUCTURE.md)
- Backend work the frontend expects: [BACKEND_CHANGES.md](BACKEND_CHANGES.md)

## Testing

- **Test tracker (shared spreadsheet):** https://claude.ai/artifact/VVHvdVD9jpXYZ4gNNZ7Kf5
  Setup, all 270 test cases with a Status column (Not run / Pass / Fail / Blocked), and a summary per portal. Ask the owner for access if it doesn't open.
- **Test scenarios (readable version):** [TEST_SCENARIOS.md](TEST_SCENARIOS.md)
- **CSV snapshots:** [TEST_CASES.csv](TEST_CASES.csv), [TEST_SETUP.csv](TEST_SETUP.csv)

## Running it

```bash
npm install
npm run dev      # local dev server
npm run build    # production build into dist/
```

Pushing to `main` builds and deploys the site to GitHub Pages.
