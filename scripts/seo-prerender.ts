import type { Plugin } from 'vite';
import defaultLinks from '../data/links.json';
import { sanitizeUrl } from '../src/lib/dom';

const htmlEntities: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

export function prerenderSeo(): Plugin {
  return {
    name: 'ta13-seo-prerender',
    transformIndexHtml(html) {
      const listMarker = '<!-- public-links -->';
      const noscriptList = /(<noscript>[\s\S]*?)<!-- public-links -->([\s\S]*?<\/noscript>)/;
      const personBlock = /(<!-- person-schema -->\s*<script type="application\/ld\+json">)([\s\S]*?)(<\/script>)/;
      const github = sanitizeUrl(html.match(/id="githubHeaderLink" href="([^"]+)"/)?.[1]);
      if (!noscriptList.test(html) || html.split(listMarker).length !== 2 || !personBlock.test(html) || !github?.startsWith('https:')) {
        throw new Error('Missing SEO <noscript> marker, Person schema, or GitHub profile link');
      }

      const links = defaultLinks.filter(({ visible }) => visible).map(({ id, title, url }) => {
        const href = sanitizeUrl(url);
        if (!href) throw new Error('Invalid public link URL for ' + id);
        return { title, href };
      });
      const items = links.map(({ title, href }) =>
        '<li><a class="quiet quiet-framed" href="' + escapeHtml(href) + '">' + escapeHtml(title) + '</a></li>',
      ).join('');
      const profileUrls = links.map(({ href }) => href).filter((href) => href.startsWith('https:'));

      return html.replace(personBlock, (_match, open: string, json: string, close: string) => {
        const person = JSON.parse(json);
        person.sameAs = [...new Set([...person.sameAs, github, ...profileUrls])];
        const schema = JSON.stringify(person).replace(/</g, '\\u003c');
        return open + '\n  ' + schema + '\n  ' + close;
      }).replace(noscriptList, (_match, before: string, after: string) => before + items + after);
    },
  };
}
