// Renders the profile stats card as static SVGs: node scripts/stats-card.mjs <user> <out-dir>
// Needs GITHUB_TOKEN. Card layout and stat definitions are adapted from
// https://github.com/rowkavdev/GitHub-profile-stats (MIT, Copyright (c) 2026 rowkav09).
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const THEMES = {
  "github-stats.svg": { bg: "#ffffff", title: "#1f2328", text: "#24292f", track: "#d0d7de" },
  "github-stats-dark.svg": { bg: "#0d1117", title: "#f9db2c", text: "#bfbdb6", track: "#1b1f29" },
};

const QUERY = `query($login: String!) {
  user(login: $login) {
    name
    login
    repositories(first: 100, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false,
                 orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes { stargazerCount }
    }
    contributionsCollection {
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      contributionCalendar {
        totalContributions
        weeks { contributionDays { contributionCount date } }
      }
    }
  }
}`;

async function fetchUser(login, token) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "stats-card" },
    body: JSON.stringify({ query: QUERY, variables: { login } }),
  });
  if (!res.ok) throw new Error(`GitHub API responded with ${res.status}`);
  const { data, errors } = await res.json();
  if (errors) throw new Error(errors[0].message);
  return data.user;
}

function computeStats(user) {
  const contrib = user.contributionsCollection;
  const calendar = contrib.contributionCalendar;
  const today = new Date().toISOString().slice(0, 10);
  const days = calendar.weeks
    .flatMap((week) => week.contributionDays)
    .filter((day) => day.date <= today)
    .map((day) => day.contributionCount);

  const lastWeek = days.slice(-7);
  const week = lastWeek.reduce((sum, count) => sum + count, 0);

  // An empty today does not end a streak that ran through yesterday.
  let i = days.length - 1;
  if (days[i] === 0) i--;
  let streak = 0;
  while (days[i--] > 0) streak++;

  const activity = Math.round((lastWeek.filter((count) => count > 0).length / 7) * 100);
  const score = activity * 0.5 + Math.min(streak / 7, 1) * 25 + Math.min(week / 20, 1) * 25;
  const grades = [[80, "A+"], [65, "A"], [50, "B+"], [35, "B"], [20, "C"], [0, "D"]];

  return {
    title: `${user.name || user.login}'s GitHub Stats`,
    activity,
    grade: grades.find(([min]) => score >= min)[1],
    rows: [
      ["Contributions (Past Year)", calendar.totalContributions],
      ["Commits (Past Year)", contrib.totalCommitContributions],
      ["Contributions This Week", week],
      ["Current Streak", `${streak} ${streak === 1 ? "day" : "days"}`],
      ["Pull Requests", contrib.totalPullRequestContributions],
      ["Issues Opened", contrib.totalIssueContributions],
      ["Public Repos", user.repositories.totalCount],
      ["Total Stars Earned", user.repositories.nodes.reduce((sum, repo) => sum + repo.stargazerCount, 0)],
    ],
  };
}

const escapeXml = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function renderCard({ title, activity, grade, rows }, theme) {
  const width = 495;
  const rowHeight = 25;
  const top = 60;
  const height = top + rows.length * rowHeight + 20;
  const radius = 40;
  const cx = 425;
  const cy = top + (rows.length * rowHeight) / 2;
  const circumference = 2 * Math.PI * radius;
  const font = "'Segoe UI', Ubuntu, Sans-Serif";

  const rowsSvg = rows.map(([label, value], i) => {
    const y = top + i * rowHeight + 12.5;
    return `  <g class="row" style="animation-delay:${i * 150}ms">
    <text x="25" y="${y}" class="label">${escapeXml(label)}:</text>
    <text x="350" y="${y}" class="value" text-anchor="end">${escapeXml(value.toLocaleString("en-US"))}</text>
  </g>`;
  }).join("\n");

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${escapeXml(title)}">
  <title>${escapeXml(title)}</title>
  <style>
    .title { font: 600 18px ${font}; fill: ${theme.title}; animation: fadeIn .8s ease-in-out forwards; }
    .label { font: 400 14px ${font}; fill: ${theme.text}; }
    .value { font: 700 14px ${font}; fill: ${theme.text}; }
    .grade { font: 800 20px ${font}; fill: ${theme.title}; }
    .percent { font: 600 11px ${font}; fill: ${theme.text}; opacity: 0.7; }
    .row { opacity: 0; animation: fadeIn .3s ease-in-out forwards; }
    .ring { animation: ringFill 1.2s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
    @keyframes fadeIn { from { opacity: 0 } to { opacity: 1 } }
    @keyframes ringFill { from { stroke-dashoffset: ${circumference} } }
    @media (prefers-reduced-motion: reduce) {
      .title, .row, .ring { animation: none; opacity: 1; }
    }
  </style>
  <rect width="${width}" height="${height}" fill="${theme.bg}"/>
  <text x="25" y="43" class="title">${escapeXml(title)}</text>
${rowsSvg}
  <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${theme.track}" stroke-width="5" opacity="0.3"/>
  <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${theme.title}" stroke-width="5" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${circumference * (1 - activity / 100)}" transform="rotate(-90 ${cx} ${cy})" class="ring"/>
  <text x="${cx}" y="${cy - 6}" text-anchor="middle" class="grade">${grade}</text>
  <text x="${cx}" y="${cy + 12}" text-anchor="middle" class="percent">${activity}%</text>
</svg>
`;
}

const [login, outDir] = process.argv.slice(2);
const token = process.env.GITHUB_TOKEN;
if (!login || !outDir || !token) {
  console.error("Usage: GITHUB_TOKEN=... node scripts/stats-card.mjs <user> <out-dir>");
  process.exit(1);
}

const stats = computeStats(await fetchUser(login, token));
await mkdir(outDir, { recursive: true });
for (const [file, theme] of Object.entries(THEMES)) {
  await writeFile(join(outDir, file), renderCard(stats, theme));
}
