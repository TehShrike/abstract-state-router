// Parses the part of a URL that comes after the "?".
//
// A key that shows up once gets a single value, and a key that shows up more than once gets an array of its values.
// A value is a string, or null for a key with no "=", because that is what abstract-state-router
// puts in the URL for a null parameter.

// URLSearchParams turns "+" into a space, and leaves malformed percent-encoding alone instead of throwing
const decode = string => new URLSearchParams(`=${ string }`).get(``)

export default function parseQuerystring(querystring) {
	const parameters = new Map()

	querystring.split(`&`).filter(pair => pair).forEach(pair => {
		const equalsIndex = pair.indexOf(`=`)
		const hasValue = equalsIndex !== -1
		const key = decode(hasValue ? pair.slice(0, equalsIndex) : pair)
		const value = hasValue ? decode(pair.slice(equalsIndex + 1)) : null

		parameters.set(key, parameters.has(key) ? [].concat(parameters.get(key), value) : value)
	})

	return Object.fromEntries(parameters)
}
