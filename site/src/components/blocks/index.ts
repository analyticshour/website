// Portable Text blocks that render our way, not EmDash's. Goes in <PortableText>'s
// components as `type`.
import Embed from "./Embed.astro";
import Iframe from "./Iframe.astro";

export const blocks = { iframe: Iframe, embed: Embed };
