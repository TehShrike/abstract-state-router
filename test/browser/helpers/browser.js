import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const pageBundlePath = new URL(`../build/page-bundle.js`, import.meta.url)

const html = `<!DOCTYPE html>
<html>
	<head><title>abstract-state-router browser tests</title></head>
	<body>
		<div id="root"></div>
		<script src="/page-bundle.js"></script>
	</body>
</html>`

const frameHostHtml = `<!DOCTYPE html>
<html>
	<body>
		<iframe src="/"></iframe>
	</body>
</html>`

export default async function startBrowser() {
	const pageBundle = await readFile(pageBundlePath)

	const server = createServer((request, response) => {
		if (request.url === `/page-bundle.js`) {
			response.writeHead(200, { 'content-type': `text/javascript` })
			response.end(pageBundle)
		} else if (request.url === `/frame-host`) {
			response.writeHead(200, { 'content-type': `text/html` })
			response.end(frameHostHtml)
		} else {
			response.writeHead(200, { 'content-type': `text/html` })
			response.end(html)
		}
	})

	await new Promise(resolve => server.listen(0, `127.0.0.1`, resolve))
	const origin = `http://127.0.0.1:${ server.address().port }`

	const browser = await chromium.launch()

	// Every page gets its own context, and so its own history.
	// With inFrame, the test page is loaded into an iframe, where browsers do not let pages cancel traversals.
	// hash is the hash of the URL that the page is opened with.
	async function openPage({ inFrame = false, hash = `` } = {}) {
		const context = await browser.newContext()
		const topPage = await context.newPage()
		const errors = []
		topPage.on(`pageerror`, error => errors.push(error))
		await topPage.goto(origin + (inFrame ? `/frame-host` : `/${ hash }`))

		// A Playwright Frame has the same evaluate and click methods as a Page
		const page = inFrame ? topPage.frames().find(frame => frame !== topPage.mainFrame()) : topPage
		await page.waitForFunction(() => !!window.asrTest)

		const cdp = await context.newCDPSession(topPage)

		// Let the page respond to whatever just happened, including history traversals, which are asynchronous
		const settle = () => topPage.waitForTimeout(100)

		// The same thing that the browser's Back and Forward buttons do.
		// Playwright's goBack and goForward wait for a navigation that never happens when the page cancels it.
		async function pressHistoryButton(delta) {
			const { currentIndex, entries } = await cdp.send(`Page.getNavigationHistory`)
			await cdp.send(`Page.navigateToHistoryEntry`, { entryId: entries[currentIndex + delta].id })
			await settle()
		}

		return {
			page,
			errors,
			settle,
			pressBack: () => pressHistoryButton(-1),
			pressForward: () => pressHistoryButton(1),
			// The hash of every history entry, and which entry the user is on
			history: () => page.evaluate(() => ({
				hashes: window.navigation.entries().map(entry => new URL(entry.url).hash),
				index: window.navigation.currentEntry.index,
			})),
			close: () => context.close(),
		}
	}

	return {
		openPage,
		async stop() {
			await browser.close()
			await new Promise(resolve => server.close(resolve))
		},
	}
}
