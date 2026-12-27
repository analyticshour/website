// No imports: the tests load this file without Astro.

/** Where the hosts are: a section of the About page. `search` (campaign tags) goes before the #. */
export const hostsUrl = (search = "") => `/about/${search}#hosts`;
