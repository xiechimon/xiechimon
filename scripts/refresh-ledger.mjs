// Regenerates the upstream-contribution count in README.md from live GitHub data.
// The count between the STATS markers is produced by this script, so it cannot go stale.
//
//   GH_TOKEN=$(gh auth token) node scripts/refresh-ledger.mjs
//
// Requires the token to have read access to public repos (the default GITHUB_TOKEN does).

import { readFile, writeFile } from 'node:fs/promises'

const LOGIN = 'xiechimon'
const README = new URL('../README.md', import.meta.url)
// Same filter as the GraphQL query below, so the linked list matches the count.
const LIST_URL =
	'https://github.com/search?q=is%3Apr+author%3Axiechimon+is%3Amerged+-user%3Axiechimon+-org%3Acairn-workspace&type=pullrequests'

const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
if (!token) {
	console.error('Set GH_TOKEN or GITHUB_TOKEN.')
	process.exit(1)
}

// Merged PRs authored by LOGIN in repos owned by someone else.
const QUERY = `query($q: String!, $cursor: String) {
	search(query: $q, type: ISSUE, first: 100, after: $cursor) {
		pageInfo { hasNextPage endCursor }
		nodes {
			... on PullRequest {
				number
				url
				closedAt
				repository { nameWithOwner stargazerCount }
			}
		}
	}
}`

async function searchAll() {
	const nodes = []
	let cursor = null
	do {
		const res = await fetch('https://api.github.com/graphql', {
			method: 'POST',
			headers: { authorization: `bearer ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify({
				query: QUERY,
				variables: { q: `author:${LOGIN} is:pr is:merged -user:${LOGIN} -org:cairn-workspace`, cursor },
			}),
		})
		if (!res.ok) throw new Error(`GraphQL ${res.status}: ${await res.text()}`)
		const { data, errors } = await res.json()
		if (errors) throw new Error(JSON.stringify(errors))
		nodes.push(...data.search.nodes.filter(Boolean))
		cursor = data.search.pageInfo.hasNextPage ? data.search.pageInfo.endCursor : null
	} while (cursor)
	return nodes
}

function group(prs) {
	const byRepo = new Map()
	for (const pr of prs) {
		const key = pr.repository.nameWithOwner
		const row = byRepo.get(key) ?? {
			repo: key,
			stars: pr.repository.stargazerCount,
			prs: 0,
			latest: pr.closedAt,
		}
		row.prs += 1
		if (pr.closedAt > row.latest) row.latest = pr.closedAt
		byRepo.set(key, row)
	}
	return [...byRepo.values()].sort((a, b) => b.stars - a.stars)
}

function renderStats(rows, prs) {
	const big = rows.filter((r) => r.stars >= 30000).length
	return `[${prs.length} merged pull requests](${LIST_URL}) across ${rows.length} upstream projects, ${big} of them with 30k+ stars.`
}

function replaceBlock(markdown, name, content) {
	const re = new RegExp(`(<!-- ${name}:START -->)[\\s\\S]*?(<!-- ${name}:END -->)`)
	if (!re.test(markdown)) throw new Error(`Markers ${name}:START / ${name}:END not found in README.md`)
	return markdown.replace(re, `$1\n${content}\n$2`)
}

const prs = await searchAll()
const rows = group(prs)
let readme = await readFile(README, 'utf8')
readme = replaceBlock(readme, 'STATS', renderStats(rows, prs))
await writeFile(README, readme)
console.log(`${prs.length} merged PRs across ${rows.length} repos written to README.md`)