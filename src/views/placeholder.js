import { h } from '../dom.js';
import { page, backLink } from './layout.js';

// Screens from later build steps.
export function placeholder(title) {
  return async ({ profile }) => page(profile, title,
    h('p', {}, 'Această secțiune va fi disponibilă în curând.'),
    backLink(),
  );
}
