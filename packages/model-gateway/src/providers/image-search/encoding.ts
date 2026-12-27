export function base64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let encoded = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]!, second = bytes[index + 1], third = bytes[index + 2]
    const block = (first << 16) | ((second ?? 0) << 8) | (third ?? 0)
    encoded += alphabet.charAt((block >> 18) & 63) + alphabet.charAt((block >> 12) & 63)
      + (second === undefined ? '=' : alphabet.charAt((block >> 6) & 63))
      + (third === undefined ? '=' : alphabet.charAt(block & 63))
  }
  return encoded
}
