import { test, before, after } from 'node:test'
import assert from 'node:assert'
import startBrowser from './helpers/browser.js'

let browser = null
before(async() => {
	browser = await startBrowser()
})
after(() => browser.stop())

// Opens a page with a router whose routes record every call in window.calls
async function openPageWithRouter(options) {
	const testPage = await browser.openPage(options)

	await testPage.page.evaluate(() => {
		const router = window.asrTest.makeNavigationRouter()
		window.router = router
		window.calls = []
		window.cancelNavigations = false
		// Called with the navigation details right after a route callback cancels a navigation
		window.afterCancel = () => {}

		const addRoute = route => router.add(route, (parameters, navigation) => {
			window.calls.push({ route, parameters, navigationType: navigation && navigation.navigationType })
			window.lastNavigation = navigation
			if (window.cancelNavigations) {
				navigation.cancel()
				window.afterCancel(navigation)
			}
		})

		addRoute(`/a`)
		addRoute(`/b`)
		addRoute(`/c`)
		addRoute(`/thing/:id`)

		router.on(`not found`, (path, parameters) => {
			window.calls.push({ notFound: path, parameters, hashAtTheTime: window.location.hash })
		})

		document.body.insertAdjacentHTML(`beforeend`, `<a id="link-to-b" href="#/b">b</a>`)
	})

	const { page, settle } = testPage

	return {
		...testPage,
		go: async path => {
			await page.evaluate(path => window.router.go(path), path)
			await settle()
		},
		replace: async path => {
			await page.evaluate(path => window.router.replace(path), path)
			await settle()
		},
		// Returns the calls since the last time this was called
		takeCalls: () => page.evaluate(() => window.calls.splice(0)),
		setCancelNavigations: cancel => page.evaluate(cancel => {
			window.cancelNavigations = cancel
		}, cancel),
		retry: async() => {
			await page.evaluate(() => window.lastNavigation.retry())
			await settle()
		},
		assertNoPageErrors: () => assert.deepStrictEqual(testPage.errors, []),
	}
}

// History ends up as [ '', '#/a', '#/b', '#/c' ] with the user on #/c
async function openPageOnC(options) {
	const testPage = await openPageWithRouter(options)
	await testPage.go(`/a`)
	await testPage.go(`/b`)
	await testPage.go(`/c`)
	await testPage.takeCalls()
	return testPage
}

const call = (route, navigationType, parameters = {}) => ({ route, parameters, navigationType })

test(`throws an error when there is no Navigation API`, async() => {
	const { page, close } = await browser.openPage()

	const message = await page.evaluate(() => {
		try {
			window.asrTest.makeNavigationRouter({ window: { location: window.location } })
			return null
		} catch (err) {
			return err.message
		}
	})

	assert.match(message, /Navigation API/)
	await close()
})

test(`evaluateCurrent calls the route that matches the URL the page was opened with`, async() => {
	const { page, takeCalls, history, close } = await openPageWithRouter({ hash: `#/thing/7?color=red` })

	await page.evaluate(() => window.router.evaluateCurrent(`/a`))

	assert.deepStrictEqual(await takeCalls(), [ call(`/thing/:id`, undefined, { id: `7`, color: `red` }) ])
	assert.deepStrictEqual(await history(), { hashes: [ `#/thing/7?color=red` ], index: 0 })
	await close()
})

for (const hash of [ ``, `#`, `#/` ]) {
	test(`evaluateCurrent replaces the URL with the default path when the page was opened with the hash "${ hash }"`, async() => {
		const { page, settle, takeCalls, history, close } = await openPageWithRouter({ hash })

		await page.evaluate(() => window.router.evaluateCurrent(`/a`))
		await settle()

		assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `replace`) ])
		assert.deepStrictEqual(await history(), { hashes: [ `#/a` ], index: 0 })
		await close()
	})
}

test(`evaluateCurrent uses a URL of / when the default path is /`, async() => {
	const { page, settle, takeCalls, history, close } = await openPageWithRouter({ hash: `#/` })

	await page.evaluate(() => {
		window.router.add(`/`, () => window.calls.push(`the / route`))
		window.router.evaluateCurrent(`/`)
	})
	await settle()

	assert.deepStrictEqual(await takeCalls(), [ `the / route` ])
	assert.deepStrictEqual(await history(), { hashes: [ `#/` ], index: 0 })
	await close()
})

test(`go adds a history entry and replace does not`, async() => {
	const { go, replace, takeCalls, history, assertNoPageErrors, close } = await openPageWithRouter()

	await go(`/a`)
	await go(`/b`)
	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `push`), call(`/b`, `push`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b` ], index: 2 })

	await replace(`/c`)
	assert.deepStrictEqual(await takeCalls(), [ call(`/c`, `replace`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/c` ], index: 2 })

	assertNoPageErrors()
	await close()
})

test(`go and replace do nothing when the path is already the current one`, async() => {
	const { go, replace, takeCalls, history, close } = await openPageOnC()

	await go(`/c`)
	await replace(`/c`)

	assert.deepStrictEqual(await takeCalls(), [])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 3 })
	await close()
})

test(`go works right after a navigation to the same path was cancelled`, async() => {
	const { page, settle, takeCalls, history, close } = await openPageOnC()

	await page.evaluate(() => {
		window.cancelNavigations = true
		window.router.go(`/a`)
		window.cancelNavigations = false
		window.router.go(`/a`)
	})
	await settle()

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `push`), call(`/a`, `push`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c`, `#/a` ], index: 4 })
	await close()
})

test(`location.get returns the current path`, async() => {
	const { page, go, close } = await openPageWithRouter()

	assert.strictEqual(await page.evaluate(() => window.router.location.get()), ``)
	await go(`/thing/7?color=red`)
	assert.strictEqual(await page.evaluate(() => window.router.location.get()), `/thing/7?color=red`)
	await close()
})

test(`the Back and Forward buttons are traversals`, async() => {
	const { page, settle, pressBack, pressForward, takeCalls, history, close } = await openPageOnC()

	await pressBack()
	assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 2 })

	await pressForward()
	assert.deepStrictEqual(await takeCalls(), [ call(`/c`, `traverse`) ])

	await page.evaluate(() => window.history.go(-2))
	await settle()
	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `traverse`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 1 })
	await close()
})

test(`a link click and a change to location.hash are pushes`, async() => {
	const { page, settle, takeCalls, history, close } = await openPageWithRouter()

	await page.click(`#link-to-b`)
	await settle()
	assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `push`) ])

	await page.evaluate(() => {
		window.location.hash = `/c`
	})
	await settle()
	assert.deepStrictEqual(await takeCalls(), [ call(`/c`, `push`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/b`, `#/c` ], index: 2 })
	await close()
})

test(`parameters come from the path and the querystring`, async() => {
	const { go, takeCalls, close } = await openPageWithRouter()

	await go(`/thing/caf%C3%A9?name=a+b&symbol=%26&tag=x&tag=y&id=ignored&empty=&no%20value&mixed&mixed=1`)

	assert.deepStrictEqual(await takeCalls(), [
		call(`/thing/:id`, `push`, { id: `café`, name: `a b`, symbol: `&`, tag: [ `x`, `y` ], empty: ``, 'no value': null, mixed: [ null, `1` ] }),
	])
	await close()
})

test(`a second # in the URL is not part of the path`, async() => {
	const { go, takeCalls, close } = await openPageWithRouter()

	await go(`/a?x=1#some-heading`)

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `push`, { x: `1` }) ])
	await close()
})

test(`the first route that was added wins`, async() => {
	const { page, go, takeCalls, close } = await openPageWithRouter()

	await page.evaluate(() => window.router.add(`/:anything`, () => window.calls.push(`the catch-all route`)))
	await go(`/a`)
	await go(`/z`)

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `push`), `the catch-all route` ])
	await close()
})

test(`"not found" is emitted after the URL changes`, async() => {
	const { go, takeCalls, history, close } = await openPageWithRouter()

	await go(`/nope?x=1`)

	assert.deepStrictEqual(await takeCalls(), [ { notFound: `/nope`, parameters: { x: `1` }, hashAtTheTime: `#/nope?x=1` } ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/nope?x=1` ], index: 1 })
	await close()
})

test(`evaluateCurrent emits "not found"`, async() => {
	const { page, takeCalls, close } = await openPageWithRouter({ hash: `#/nope` })

	await page.evaluate(() => window.router.evaluateCurrent(`/a`))

	assert.deepStrictEqual(await takeCalls(), [ { notFound: `/nope`, parameters: {}, hashAtTheTime: `#/nope` } ])
	await close()
})

test(`route callbacks are called before the URL changes, and committed resolves after`, async() => {
	const { page, pressBack, close } = await openPageOnC()

	const recordHashes = () => page.evaluate(() => {
		window.hashes = []
		window.router.add(`/timing`, (parameters, navigation) => {
			window.hashes.push(`called at ${ window.location.hash }`)
			navigation.committed.then(() => window.hashes.push(`committed at ${ window.location.hash }`))
		})
	})

	await recordHashes()
	await page.evaluate(() => window.router.go(`/timing`))
	await page.evaluate(() => window.router.go(`/a`))
	await pressBack()

	assert.deepStrictEqual(await page.evaluate(() => window.hashes), [
		`called at #/c`,
		`committed at #/timing`,
		`called at #/a`,
		`committed at #/timing`,
	])
	await close()
})

test(`cancel stops a push before the URL changes`, async() => {
	const { page, go, settle, setCancelNavigations, takeCalls, history, assertNoPageErrors, close } = await openPageOnC()
	const unchanged = { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 3 }

	await page.evaluate(() => {
		window.hashChanges = 0
		window.addEventListener(`hashchange`, () => window.hashChanges++)
	})
	await setCancelNavigations(true)

	await go(`/a`)
	assert.deepStrictEqual(await history(), unchanged)

	await page.click(`#link-to-b`)
	await settle()
	assert.deepStrictEqual(await history(), unchanged)

	await page.evaluate(() => {
		window.location.hash = `/a`
	})
	await settle()
	assert.deepStrictEqual(await history(), unchanged)

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `push`), call(`/b`, `push`), call(`/a`, `push`) ])
	assert.strictEqual(await page.evaluate(() => window.hashChanges), 0)
	assertNoPageErrors()
	await close()
})

test(`cancel stops a replace`, async() => {
	const { replace, setCancelNavigations, takeCalls, history, close } = await openPageOnC()

	await setCancelNavigations(true)
	await replace(`/a`)

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `replace`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 3 })
	await close()
})

test(`cancel does nothing after the route callback returns`, async() => {
	const { page, go, history, close } = await openPageOnC()

	await go(`/a`)
	await page.evaluate(() => window.lastNavigation.cancel())

	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c`, `#/a` ], index: 4 })
	await close()
})

// In an iframe the browser does not let the page cancel traversals, so the router has to undo them afterwards
for (const inFrame of [ false, true ]) {
	const where = inFrame ? `in an iframe, where traversals can not be cancelled` : `in a top-level page`

	test(`cancel keeps the user on the same entry when they press Back or Forward ${ where }`, async() => {
		const testPage = await openPageOnC({ inFrame })
		const { page, pressBack, pressForward, setCancelNavigations, takeCalls, history, assertNoPageErrors, close } = testPage

		await page.evaluate(() => {
			window.cancelable = []
			window.navigation.addEventListener(`navigate`, event => window.cancelable.push(event.cancelable))
		})

		await setCancelNavigations(true)
		await pressBack()

		assert.strictEqual(await page.evaluate(() => window.cancelable[0]), !inFrame)
		assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`) ])
		assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 3 })
		assert.strictEqual(await page.evaluate(() => window.location.hash), `#/c`)

		await setCancelNavigations(false)
		await pressBack()
		await pressBack()

		assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`), call(`/a`, `traverse`) ])
		assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 1 })

		await setCancelNavigations(true)
		await pressForward()

		assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`) ])
		assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 1 })

		assertNoPageErrors()
		await close()
	})

	test(`retry repeats a cancelled Back press as a traversal ${ where }`, async() => {
		const { pressBack, retry, setCancelNavigations, takeCalls, history, assertNoPageErrors, close } = await openPageOnC({ inFrame })

		await setCancelNavigations(true)
		await pressBack()
		await setCancelNavigations(false)
		await retry()

		assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`), call(`/b`, `traverse`) ])
		assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 2 })
		assertNoPageErrors()
		await close()
	})

	// A canLeaveState function that saves and then calls retry() can get there at any of these times.
	// The browser drops a traversal that starts in the same task as the one that was cancelled,
	// and in an iframe the router is still moving the user back for a few milliseconds.
	for (const when of [ `in a microtask`, `in a new task`, `after 1 ms` ]) {
		test(`retry works ${ when } after a Back press was cancelled ${ where }`, async() => {
			const { page, pressBack, takeCalls, history, assertNoPageErrors, close } = await openPageOnC({ inFrame })

			await page.evaluate(when => {
				const schedule = {
					'in a microtask': fn => queueMicrotask(fn),
					'in a new task': fn => setTimeout(fn, 0),
					'after 1 ms': fn => setTimeout(fn, 1),
				}[when]

				window.afterCancel = navigation => {
					window.cancelNavigations = false
					schedule(() => navigation.retry())
				}
				window.cancelNavigations = true
			}, when)

			await pressBack()

			assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`), call(`/b`, `traverse`) ])
			assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 2 })
			assertNoPageErrors()
			await close()
		})
	}

	test(`retry works after two Back presses in a row were cancelled ${ where }`, async() => {
		const { page, pressBack, settle, takeCalls, history, assertNoPageErrors, close } = await openPageOnC({ inFrame })

		// The first Back press is retried right as the second one is cancelled
		await page.evaluate(() => {
			const cancelled = []
			window.afterCancel = navigation => {
				cancelled.push(navigation)
				if (cancelled.length === 2) {
					window.cancelNavigations = false
					queueMicrotask(() => cancelled[0].retry())
				}
			}
			window.cancelNavigations = true
		})

		await pressBack()
		await pressBack()
		await settle()

		assert.deepStrictEqual(await takeCalls(), [ call(`/b`, `traverse`), call(`/b`, `traverse`), call(`/b`, `traverse`) ])
		assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c` ], index: 2 })
		assertNoPageErrors()
		await close()
	})
}

test(`retry repeats a cancelled push as a push`, async() => {
	const { go, retry, setCancelNavigations, takeCalls, history, close } = await openPageOnC()

	await setCancelNavigations(true)
	await go(`/a?x=1`)
	await setCancelNavigations(false)
	await retry()

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `push`, { x: `1` }), call(`/a`, `push`, { x: `1` }) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c`, `#/a?x=1` ], index: 4 })
	await close()
})

test(`retry repeats a cancelled replace as a replace`, async() => {
	const { replace, retry, setCancelNavigations, takeCalls, history, close } = await openPageOnC()

	await setCancelNavigations(true)
	await replace(`/a`)
	await setCancelNavigations(false)
	await retry()

	assert.deepStrictEqual(await takeCalls(), [ call(`/a`, `replace`), call(`/a`, `replace`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/a` ], index: 3 })
	await close()
})

test(`retry of a traversal pushes when the history entry is gone`, async() => {
	const { page, go, pressBack, pressForward, settle, setCancelNavigations, takeCalls, history, assertNoPageErrors, close } = await openPageOnC()

	await pressBack()
	await setCancelNavigations(true)
	await pressForward()
	await page.evaluate(() => {
		window.cancelledForwardPress = window.lastNavigation
	})
	await setCancelNavigations(false)
	// This drops the #/c entry that the Forward press was going to
	await go(`/a`)
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/a` ], index: 3 })
	await takeCalls()

	await page.evaluate(() => window.cancelledForwardPress.retry())
	await settle()

	assert.deepStrictEqual(await takeCalls(), [ call(`/c`, `push`) ])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/a`, `#/c` ], index: 4 })
	assertNoPageErrors()
	await close()
})

test(`stop makes the router ignore navigations`, async() => {
	const { page, settle, takeCalls, history, close } = await openPageOnC()

	await page.evaluate(() => {
		window.router.stop()
		window.location.hash = `/a`
	})
	await settle()

	assert.deepStrictEqual(await takeCalls(), [])
	assert.deepStrictEqual(await history(), { hashes: [ ``, `#/a`, `#/b`, `#/c`, `#/a` ], index: 4 })
	await close()
})
