// A small stand-in for the parts of a browser window that lib/navigation-router.js uses,
// so that the router can run in Node. Everything happens in one document, so every URL change
// is a hash change.

const withoutHash = url => url.split(`#`)[0]

export default function makeFakeWindow(initialUrl = `http://localhost/`) {
	const listeners = {
		navigate: new Set(),
		currententrychange: new Set(),
		navigateerror: new Set(),
	}

	let nextKey = 0
	const makeEntry = url => ({ key: `entry-${ nextKey++ }`, url })

	let entries = [ makeEntry(initialUrl) ]
	let currentIndex = 0
	let ongoingNavigation = null
	// The key of the entry that a traversal went for, until the task that it happened in is over
	let traversalKeyInThisTask = null

	const emit = (type, event = {}) => [ ...listeners[type] ].forEach(listener => listener(event))

	// Returns true if the navigation was committed
	function runNavigation({ navigationType, url, key, cancelable, commit }) {
		const originUrl = entries[currentIndex].url

		if (ongoingNavigation) {
			// A navigation that starts while a navigate event is being dispatched aborts the earlier one
			ongoingNavigation.aborted = true
			emit(`navigateerror`)
		}

		const thisNavigation = { aborted: false }
		ongoingNavigation = thisNavigation
		let defaultPrevented = false

		emit(`navigate`, {
			navigationType,
			cancelable,
			hashChange: withoutHash(url) === withoutHash(originUrl) && url !== originUrl,
			destination: { url, key },
			preventDefault() {
				defaultPrevented = defaultPrevented || cancelable
			},
		})

		if (thisNavigation.aborted) {
			return false
		}

		ongoingNavigation = null

		if (defaultPrevented) {
			emit(`navigateerror`)
			return false
		}

		commit()
		emit(`currententrychange`)
		return true
	}

	const promisesFor = promise => ({
		committed: promise,
		finished: promise.then(() => {}),
	})

	function navigate(url, { history = `auto` } = {}) {
		const destinationUrl = new URL(url, entries[currentIndex].url).href
		const navigationType = history === `replace` ? `replace` : `push`

		const committed = runNavigation({
			navigationType,
			url: destinationUrl,
			key: ``,
			cancelable: true,
			commit() {
				if (navigationType === `replace`) {
					entries[currentIndex] = { key: entries[currentIndex].key, url: destinationUrl }
				} else {
					entries = [ ...entries.slice(0, currentIndex + 1), makeEntry(destinationUrl) ]
					currentIndex = entries.length - 1
				}
			},
		})

		return promisesFor(committed ? Promise.resolve() : Promise.reject(new Error(`The navigation was aborted`)))
	}

	// Real traversals are asynchronous too
	function traverseTo(key, { cancelable = true } = {}) {
		if (key === entries[currentIndex].key) {
			// Browsers decide this when traverseTo is called, even if another traversal is about to move away
			return promisesFor(Promise.resolve())
		}

		if (key === traversalKeyInThisTask) {
			// Chrome does this even if the page cancelled that traversal
			return promisesFor(Promise.reject(new Error(`Invalid key`)))
		}

		return promisesFor(new Promise((resolve, reject) => {
			setTimeout(() => {
				const index = entries.findIndex(entry => entry.key === key)

				if (index === -1) {
					reject(new Error(`There is no entry with the key ${ key }`))
				} else if (index === currentIndex) {
					resolve()
				} else {
					traversalKeyInThisTask = key
					// This timer starts before the page can start one in response to the traversal
					setTimeout(() => {
						if (traversalKeyInThisTask === key) {
							traversalKeyInThisTask = null
						}
					})

					const committed = runNavigation({
						navigationType: `traverse`,
						url: entries[index].url,
						key,
						cancelable,
						commit() {
							currentIndex = index
						},
					})

					if (committed) {
						resolve()
					} else {
						reject(new Error(`The navigation was aborted`))
					}
				}
			})
		}))
	}

	return {
		location: {
			get href() {
				return entries[currentIndex].url
			},
		},
		navigation: {
			get currentEntry() {
				return { ...entries[currentIndex], index: currentIndex }
			},
			entries: () => entries.map((entry, index) => ({ ...entry, index })),
			navigate,
			traverseTo,
			addEventListener: (type, listener) => listeners[type].add(listener),
			removeEventListener: (type, listener) => listeners[type].delete(listener),
		},
		// What the browser does when the user presses the Back or Forward button.
		// Browsers make these traversals non-cancelable when the user has not interacted with the page
		// since the last traversal that the page cancelled.
		async userTraversal(delta, { cancelable = true } = {}) {
			const entry = entries[currentIndex + delta]
			const { committed, finished } = traverseTo(entry.key, { cancelable })
			await Promise.allSettled([ committed, finished ])
			// Let anything that the page does in response happen
			await new Promise(resolve => setTimeout(resolve, 10))
		},
	}
}
