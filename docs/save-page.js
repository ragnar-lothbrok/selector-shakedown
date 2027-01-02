/*
 * Gives the HTML of the page as it is now, with open shadow roots and iframes
 * of the same site written into it. page.content() and "Copy outerHTML" leave
 * those out.
 *
 * In the browser: paste all of this into the console of the developer tools,
 * then run copy(savePage()).
 * From a test: run savePage() in the page and write the text to a file.
 */
function savePage(doc = document) {
  const paper = document.implementation.createHTMLDocument('');
  const write = (node) => {
    const copy = paper.importNode(node, false);
    if (node.nodeType !== Node.ELEMENT_NODE) return copy;
    if (node.shadowRoot) {
      const template = paper.createElement('template');
      template.setAttribute('shadowrootmode', 'open');
      template.content.append(...[...node.shadowRoot.childNodes].map(write));
      copy.append(template);
    }
    if (node.localName === 'template') copy.content.append(paper.importNode(node.content, true));
    copy.append(...[...node.childNodes].map(write));
    // Null for an iframe of another site: the browser lets no script read it.
    if (node.localName === 'iframe' && node.contentDocument) copy.setAttribute('srcdoc', savePage(node.contentDocument));
    return copy;
  };
  return '<!doctype html>' + write(doc.documentElement).outerHTML;
}
