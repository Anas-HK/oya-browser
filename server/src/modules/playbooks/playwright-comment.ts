/**
 * Text made safe for a line comment in generated Playwright code. It lives apart from the
 * step table so the dialect files can use it without importing the table that imports them.
 */

/**
 * Every character that ends a line in JavaScript or Python becomes a space, so nothing
 * recorded can follow a comment as code.
 */
export const oneLine = (text: string) => String(text).replace(/[\r\n\v\f\u0085\u2028\u2029]/g, ' ');
