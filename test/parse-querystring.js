import { test } from 'node:test'
import assert from 'node:assert'
import buildPath from 'page-path-builder'
import parseQuerystring from '../lib/parse-querystring.js'

test(`parseQuerystring`, async t => {
	const cases = [
		[ `an empty querystring`, ``, {} ],
		[ `a single value`, `foo=bar`, { foo: `bar` } ],
		[ `several keys`, `foo=bar&baz=qux`, { foo: `bar`, baz: `qux` } ],
		[ `an empty value is an empty string`, `foo=`, { foo: `` } ],
		[ `a key with no = is null`, `foo`, { foo: null } ],
		[ `a null next to other keys`, `foo&bar=1&baz`, { foo: null, bar: `1`, baz: null } ],
		[ `a repeated key is an array`, `foo=a&foo=b&foo=c`, { foo: [ `a`, `b`, `c` ] } ],
		[ `a repeated key keeps its values in order around other keys`, `foo=a&bar=1&foo=b`, { foo: [ `a`, `b` ], bar: `1` } ],
		[ `an array that starts with null`, `foo&foo=a`, { foo: [ null, `a` ] } ],
		[ `an array that ends with null`, `foo=a&foo`, { foo: [ `a`, null ] } ],
		[ `an array of nulls`, `foo&foo`, { foo: [ null, null ] } ],
		[ `an array with null in the middle`, `foo=a&foo&foo=b`, { foo: [ `a`, null, `b` ] } ],
		[ `an array with an empty string`, `foo=&foo=a`, { foo: [ ``, `a` ] } ],
		[ `an array with an empty string and a null`, `foo=&foo`, { foo: [ ``, null ] } ],
		[ `percent-encoded keys and values`, `caf%C3%A9=%26%3D%3F%23`, { café: `&=?#` } ],
		[ `+ is a space`, `first+name=a+b`, { 'first name': `a b` } ],
		[ `an encoded + stays a +`, `foo=a%2Bb`, { foo: `a+b` } ],
		[ `only the first = separates the key from the value`, `foo=a=b`, { foo: `a=b` } ],
		[ `malformed percent-encoding is left alone`, `foo=100%&bar=%zz`, { foo: `100%`, bar: `%zz` } ],
		[ `empty pairs are ignored`, `&&foo=a&&bar&`, { foo: `a`, bar: null } ],
	]

	for (const [ description, querystring, expected ] of cases) {
		await t.test(description, () => {
			assert.deepStrictEqual(parseQuerystring(querystring), expected)
		})
	}
})

// abstract-state-router makes its URLs with page-path-builder
test(`parseQuerystring gets back the parameters that a URL was built from`, async t => {
	const values = [
		`a`,
		``,
		null,
		`needs encoding: &=?#+ é`,
		[ `a`, `b` ],
		[ null, `a` ],
		[ `a`, null ],
		[ null, null ],
		[ `a`, null, `b` ],
		[ ``, `a` ],
		[ ``, null ],
	]

	for (const value of values) {
		await t.test(JSON.stringify(value), () => {
			const path = buildPath(`/route`, { foo: value, other: `1` })
			const querystring = path.slice(path.indexOf(`?`) + 1)

			assert.deepStrictEqual(parseQuerystring(querystring), { foo: value, other: `1` })
		})
	}

	await t.test(`an array with one value comes back as that value`, () => {
		assert.strictEqual(buildPath(`/route`, { foo: [ `a` ] }), `/route?foo=a`)
		assert.strictEqual(buildPath(`/route`, { foo: [ null ] }), `/route?foo`)
		assert.deepStrictEqual(parseQuerystring(`foo=a`), { foo: `a` })
		assert.deepStrictEqual(parseQuerystring(`foo`), { foo: null })
	})
})
