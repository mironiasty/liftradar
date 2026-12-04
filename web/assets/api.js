// The API page (api.html): its menu on the left marks the section being read: the last whose heading has reached the
// top of the window, or the last one once the page is scrolled to its end.
const links = /** @type {HTMLAnchorElement[]} */ ([...document.querySelectorAll(".side-nav a[href^='#']")]);
const targets = links.map((a) => document.getElementById(a.hash.slice(1)));

function mark() {
  const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
  let current = 0;
  targets.forEach((target, i) => {
    if (target && target.getBoundingClientRect().top <= 80) current = i;
  });
  if (atEnd) current = links.length - 1;
  links.forEach((a, i) => {
    if (i === current) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
  });
}

addEventListener("scroll", mark, { passive: true });
addEventListener("resize", mark);
mark();
