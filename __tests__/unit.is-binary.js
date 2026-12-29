const isBinary = require('../src/is-binary')

test.each([
  ['image/svg+xml', 'image/svg+xml', true],
  ['image/*+xml', 'image/svg+xml', true],
  ['application/*+json', 'application/xml', false],
  ['image/*', 'image/png', true],
  ['image/*', 'text/plain', false],
  ['application/vnd.openxmlformats-officedocument.*', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', true],
  // Values are used as regular expressions, so existing patterns must keep working
  ['image/.+', 'image/png', true],
  ['image/[a-z]+', 'image/png', true]
])('contentTypes [%s] with content-type %s', (contentType, header, expected) => {
  expect(isBinary({
    headers: { 'content-type': header },
    binarySettings: { contentTypes: [contentType], contentEncodings: [] }
  })).toBe(expected)
})
