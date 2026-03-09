const fs = require('fs');
const path = require('path');
const Papa = require('papaparse');

const WEBFLOW = path.join(__dirname, 'internship-playbook-webflow');
const CMS = path.join(__dirname, 'cms-data');
const OUT = path.join(__dirname, 'dist');

// ── Helpers ──────────────────────────────────────────────────────────────────

function readCSV(file) {
  const raw = fs.readFileSync(path.join(CMS, file), 'utf8');
  const result = Papa.parse(raw, { header: true, skipEmptyLines: true });
  return result.data;
}

function readTemplate(file) {
  return fs.readFileSync(path.join(WEBFLOW, file), 'utf8');
}

function writeOutput(file, content) {
  const outPath = path.join(OUT, file);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  if (file.endsWith('.html')) {
    content = removeTopInternships(content);
    content = removeSearchBar(content);
    content = content.replace(/<script[^>]*finsweet[^>]*cookie-consent[^>]*><\/script>/g, '');
    content = content.replace(/<section[^>]*class="callout-section"[^>]*>[\s\S]*?<\/section>/g, '');
    // Strip .html from internal links for clean URLs
    content = content.replace(/href="((?!https?:\/\/|\/\/)[^"]+)\.html"/g, 'href="$1"');

    // For 404.html, use absolute paths so styling works regardless of what URL it's served at
    if (file === '404.html') {
      content = content
        .replace(/href="css\//g, 'href="/css/')
        .replace(/href="js\//g, 'href="/js/')
        .replace(/href="images\//g, 'href="/images/')
        .replace(/src="js\//g, 'src="/js/')
        .replace(/src="images\//g, 'src="/images/')
        .replace(/href="index"/g, 'href="/"');
    }

    // Inject canonical tag (no .html, index → root /)
    const canonicalPath = file.replace(/\\/g, '/').replace(/\.html$/, '').replace(/^index$/, '');
    const canonicalUrl = `https://internship-playbook.com/${canonicalPath}`;
    content = content.replace('</head>', `  <link rel="canonical" href="${canonicalUrl}">\n</head>`);
  }
  fs.writeFileSync(outPath, content, 'utf8');
}

function removeTopInternships(html) {
  // Remove nav link
  html = html.replace(/<a[^>]+href="[^"]*top-internship-picks[^"]*"[^>]*>[^<]*<\/a>/g, '');
  // Remove wrapping footer bullet div if it becomes empty
  html = html.replace(/<div class="footer-text-bullet">\s*<\/div>/g, '');
  // Remove "New Internship Postings" slider tab
  html = html.replace(/<div class="top-internships-slide w-slide">[\s\S]*?<\/div>\s*<\/div>/g, '');
  return html;
}

function removeSearchBar(html) {
  // Remove navbar search form
  html = html.replace(/<form[^>]+class="w-form"[^>]*>[\s\S]*?<\/form>/g, '');
  // Remove standalone search section (blog post pages)
  html = html.replace(/<section[^>]+class="sidbar-link"[^>]*>[\s\S]*?<\/section>/g, '');
  return html;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

function escapeHtml(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Fix relative paths for pages in subdirectories (e.g., blog/slug.html)
function fixSubdirPaths(html) {
  return html
    .replace(/href="css\//g, 'href="../css/')
    .replace(/href="js\//g, 'href="../js/')
    .replace(/href="images\//g, 'href="../images/')
    .replace(/src="js\//g, 'src="../js/')
    .replace(/src="images\//g, 'src="../images/')
    .replace(/(href|src)="(?!http|\/\/|#|\.\.)([^"]+\.html)"/g, (m, attr, p) => `${attr}="../${p}"`)
    .replace(/action="\/search"/g, 'action="../search"');
}

// Replace a w-dyn-list block entirely (finds the outer div.w-dyn-list and replaces its guts)
// The block looks like:
//   <div class="... w-dyn-list">
//     <div role="list" class="... w-dyn-items ...">
//       <div role="listitem" class="... w-dyn-item ...">TEMPLATE</div>
//     </div>
//     <div class="... w-dyn-empty"><div>No items found.</div></div>
//   </div>
// We replace the w-dyn-items div content with real items and remove the w-dyn-empty div.
function injectList(html, outerClass, itemsHtml) {
  // Match the w-dyn-items block inside the specific w-dyn-list identified by outerClass
  const listStart = html.indexOf(`class="${outerClass} w-dyn-list"`);
  if (listStart === -1) return html;
  
  // Find the w-dyn-items div after the list start
  const itemsStart = html.indexOf('<div role="list"', listStart);
  const itemsEnd = findClosingDiv(html, itemsStart);
  
  // Find the w-dyn-empty div
  const emptyStart = html.indexOf('w-dyn-empty', itemsEnd);
  const emptyDivStart = html.lastIndexOf('<div', emptyStart);
  const emptyDivEnd = findClosingDiv(html, emptyDivStart);

  // Get the list div's opening tag
  const listDivOpen = html.substring(itemsStart, html.indexOf('>', itemsStart) + 1);
  
  const before = html.substring(0, itemsStart);
  const after = html.substring(emptyDivEnd + 6); // +6 for </div>

  return before + listDivOpen + '\n' + itemsHtml + '\n</div>\n' + after;
}

function findClosingDiv(html, openPos) {
  let depth = 0;
  let i = openPos;
  while (i < html.length) {
    if (html.startsWith('<div', i)) { depth++; i += 4; }
    else if (html.startsWith('</div>', i)) { depth--; if (depth === 0) return i; i += 6; }
    else i++;
  }
  return -1;
}

// ── Parse CSV data ────────────────────────────────────────────────────────────

const chapters = readCSV('Chapters.csv').sort((a, b) => parseInt(a.Order) - parseInt(b.Order));
const resources = readCSV('Resources.csv').sort((a, b) => parseInt(a.Order) - parseInt(b.Order));
const blogPosts = readCSV('Blog Posts.csv').sort((a, b) => new Date(b['Published On']) - new Date(a['Published On']));
const sections = readCSV('Sections.csv').sort((a, b) => parseInt(a.Order) - parseInt(b.Order));
const allModules = readCSV('Modules.csv');

const moduleBySlug = {};
allModules.forEach(m => { moduleBySlug[m.Slug] = m; });

// section slug → module slugs in order
const sectionModuleSlugs = {};
sections.forEach(s => {
  sectionModuleSlugs[s.Slug] = (s.Modules || '').split(';').map(x => x.trim()).filter(Boolean);
});

// ── Item HTML generators ──────────────────────────────────────────────────────

function chapterItem(ch, prefix = '') {
  const imgSrc = ch['Chapter Bar Background'] || '';
  const name = ch['Name'] || '';
  const firstModule = ch['First Module'] || '';
  return `<div role="listitem" class="collection-item resource-item chapter-collection-item w-dyn-item w-col w-col-2">
  <a href="${prefix}modules/${firstModule}.html" class="no-underline-link w-inline-block">
    <img src="${imgSrc}" loading="lazy" alt="${escapeHtml(name)}" height="100" class="chapter-image">
    <div class="resource-title-homepage">${escapeHtml(name)}</div>
    <div class="public-resource-status"></div>
  </a>
</div>`;
}

function blogCardHome(post) {
  const img = post['Main Image'] || '';
  const date = formatDate(post['Published On']);
  const name = post['Name'] || '';
  const slug = post['Slug'] || '';
  return `<div role="listitem" class="collection-item resource-item w-dyn-item w-col w-col-2">
  <img src="${img}" loading="lazy" alt="${escapeHtml(name)}" height="100" class="blog-image">
  <div class="role-description blog-date">${escapeHtml(date)}</div>
  <div class="resouce-right">
    <a href="blog/${slug}.html" class="resource-title">${escapeHtml(name)}</a>
  </div>
  <div class="public-resource-status"></div>
</div>`;
}

function resourceCardHome(res) {
  const img = res['Preview Image'] || '';
  const name = res['Name'] || '';
  const link = res['Link'] || '#';
  return `<div role="listitem" class="collection-item resource-item w-dyn-item w-col w-col-2">
  <img src="${img}" loading="lazy" alt="${escapeHtml(name)}" height="100" class="resource-image">
  <div class="resouce-right">
    <a href="${link}" target="_blank" rel="noopener" class="resource-title">${escapeHtml(name)}</a>
  </div>
  <div class="public-resource-status"></div>
</div>`;
}

function blogCardList(post) {
  const img = post['Main Image'] || '';
  const date = formatDate(post['Published On']);
  const name = post['Name'] || '';
  const slug = post['Slug'] || '';
  return `<div role="listitem" class="collection-item blog-page w-dyn-item">
  <img loading="lazy" src="${img}" alt="${escapeHtml(name)}" class="image-22">
  <div class="role-description blog-date">${escapeHtml(date)}</div>
  <a href="blog/${slug}.html" class="resource-title-old">${escapeHtml(name)}</a>
</div>`;
}

function resourceCardPage(res) {
  const img = res['Preview Image'] || '';
  const name = res['Name'] || '';
  const desc = res['Description'] || '';
  const link = res['Link'] || '#';
  const isPublic = res['Public Resource'] === 'true';
  return `<div role="listitem" class="collection-item resource-item on-resource-page w-dyn-item">
  <img src="${img}" loading="lazy" alt="${escapeHtml(name)}" height="100" class="resource-image on-resource-page">
  <div class="resouce-right">
    <a href="${link}" target="_blank" rel="noopener" class="resource-title">${escapeHtml(name)}</a>
    <div class="role-description resource-description">${escapeHtml(desc)}</div>
  </div>
  <div class="public-resource-status${isPublic ? '' : ' w-condition-invisible'}"></div>
</div>`;
}

// ── Build index.html ──────────────────────────────────────────────────────────

function buildIndex() {
  let html = readTemplate('index.html');

  // Ticker slide 1: most recent blog post
  const post1 = blogPosts[0];
  const post2 = blogPosts[1];

  // Replace first blog-post-slide w-dyn-list
  const slide1Items = `<div role="listitem" class="collection-item-4 w-dyn-item">
  <p class="paragraph-16">${post1['Emoji Description'] || '📝'}</p>
  <a href="blog/${post1.Slug}.html" class="recent-post-link">${escapeHtml(post1.Name)}</a>
</div>`;

  // Replace second blog-post-slide w-dyn-list
  const slide2Items = `<div role="listitem" class="collection-item-4 w-dyn-item">
  <p class="paragraph-16">${post2['Emoji Description'] || '📝'}</p>
  <a href="blog/${post2.Slug}.html" class="recent-post-link">${escapeHtml(post2.Name)}</a>
</div>`;

  // Find and replace blog-post-slide w-dyn-list blocks (there are two)
  let slideCount = 0;
  html = html.replace(/<div class="w-dyn-list">\s*<div role="list" class="w-dyn-items">\s*<div role="listitem" class="collection-item-4 w-dyn-item">\s*<p class="paragraph-16 w-dyn-bind-empty"><\/p>\s*<a href="#" class="recent-post-link"><\/a>\s*<\/div>\s*<\/div>\s*<div class="w-dyn-empty">\s*<div>No items found\.<\/div>\s*<\/div>\s*<\/div>/g, () => {
    slideCount++;
    const items = slideCount === 1 ? slide1Items : slide2Items;
    return `<div class="w-dyn-list"><div role="list" class="w-dyn-items">${items}</div></div>`;
  });

  // Chapters grid
  const chaptersHtml = chapters.map(ch => chapterItem(ch)).join('\n');
  html = html.replace(
    /<div class="collection-list-wrapper-9 background-color-fixed w-dyn-list">[\s\S]*?<\/div>\s*<\/div>\s*<div class="w-dyn-empty">[\s\S]*?<\/div>\s*<\/div>/,
    `<div class="collection-list-wrapper-9 background-color-fixed w-dyn-list"><div role="list" class="collection-list-9 w-dyn-items w-row">${chaptersHtml}</div></div>`
  );

  // Blog posts grid (top 10)
  const top10Posts = blogPosts.slice(0, 10);
  const blogHtml = top10Posts.map(p => blogCardHome(p)).join('\n');
  html = html.replace(
    /<div class="collection-list-wrapper-9 w-dyn-list">\s*<div role="list" class="collection-list-9 w-dyn-items w-row">\s*<div role="listitem" class="collection-item resource-item w-dyn-item w-col w-col-2"><img[^>]*class="blog-image[^"]*"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<div class="w-dyn-empty">[\s\S]*?<\/div>\s*<\/div>/,
    `<div class="collection-list-wrapper-9 w-dyn-list"><div role="list" class="collection-list-9 w-dyn-items w-row">${blogHtml}</div></div>`
  );

  // Resources grid (top 6 "Is Top 6" resources)
  const top6 = resources.filter(r => r['Is Top 6 Most Interesting'] === 'true').slice(0, 6);
  const resourcesHtml = top6.map(r => resourceCardHome(r)).join('\n');
  html = html.replace(
    /<div class="collection-list-wrapper-9 w-dyn-list">\s*<div role="list" class="collection-list-9 w-dyn-items w-row">\s*<div role="listitem" class="collection-item resource-item w-dyn-item w-col w-col-2"><img[^>]*class="resource-image[^"]*"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>\s*<div class="w-dyn-empty">[\s\S]*?<\/div>\s*<\/div>/,
    `<div class="collection-list-wrapper-9 w-dyn-list"><div role="list" class="collection-list-9 w-dyn-items w-row">${resourcesHtml}</div></div>`
  );

  writeOutput('index.html', html);
  console.log('✓ index.html');
}

// ── Build blog.html ───────────────────────────────────────────────────────────

function buildBlog() {
  let html = readTemplate('blog.html');

  const blogListHtml = blogPosts.map(p => blogCardList(p)).join('\n');
  html = html.replace(
    /<div class="collection-list-wrapper-5 w-dyn-list">[\s\S]*?<div class="w-dyn-empty">[\s\S]*?<\/div>\s*<\/div>/,
    `<div class="collection-list-wrapper-5 w-dyn-list"><div role="list" class="blog-post-list w-dyn-items">${blogListHtml}</div></div>`
  );

  writeOutput('blog.html', html);
  console.log('✓ blog.html');
}

// ── Build resources.html ──────────────────────────────────────────────────────

function buildResources() {
  let html = readTemplate('resources.html');

  const sections = [
    { marker: 'template-resource-list', category: 'Document Templates' },
    { marker: 'interview-prep-resource-list', category: 'Interview Prep' },
    { marker: 'other-resource-list', category: 'Other Resources' },
  ];

  sections.forEach(({ marker, category }) => {
    const catResources = resources.filter(r => r['Category'] === category);
    const itemsHtml = catResources.map(r => resourceCardPage(r)).join('\n');
    const newList = `<div class="resources-list-logged-in w-dyn-list"><div role="list" class="collection-list-7-copy w-dyn-items">\n${itemsHtml}\n</div></div>`;

    const containerStart = html.indexOf(marker);
    if (containerStart === -1) return;

    const listStart = html.indexOf('<div class="resources-list-logged-in w-dyn-list">', containerStart);
    const listEnd = findClosingDiv(html, listStart);

    html = html.substring(0, listStart) + newList + html.substring(listEnd + 6);
  });

  writeOutput('resources.html', html);
  console.log('✓ resources.html');
}

// ── Build individual blog post pages ─────────────────────────────────────────

function buildBlogPosts() {
  const template = readTemplate('detail_blog.html');

  blogPosts.forEach(post => {
    let html = template;
    const slug = post.Slug;
    const name = post.Name || '';
    const img = post['Main Image'] || '';
    const body = post['Post Body'] || '';
    const date = formatDate(post['Published On']);

    // Set page title
    html = html.replace('<title></title>', `<title>${escapeHtml(name)} | Internship Playbook</title>`);

    // Fill in content
    html = html.replace(
      '<h2 class="blog-post-title w-dyn-bind-empty"></h2>',
      `<h2 class="blog-post-title">${escapeHtml(name)}</h2>`
    );
    html = html.replace(
      /<img[^>]*class="image-24 w-dyn-bind-empty"[^>]*>/,
      img ? `<img src="${img}" loading="lazy" alt="${escapeHtml(name)}" class="image-24">` : ''
    );
    html = html.replace(
      '<div class="blog-post-rich-text w-dyn-bind-empty w-richtext"></div>',
      `<div class="blog-post-rich-text w-richtext">${body}</div>`
    );

    // Fix relative paths (since this is in blog/ subdirectory)
    html = fixSubdirPaths(html);

    writeOutput(path.join('blog', `${slug}.html`), html);
  });
  console.log(`✓ ${blogPosts.length} blog post pages`);
}

// ── Build individual resource pages ──────────────────────────────────────────

function buildResourcePages() {
  const template = readTemplate('detail_resources.html');

  resources.forEach(res => {
    let html = template;
    const slug = res.Slug;
    const name = res.Name || '';
    const desc = res.Description || '';
    const link = res.Link || '#';
    const img = res['Preview Image'] || '';
    const cat = res.Category || '';

    html = html.replace('<title></title>', `<title>${escapeHtml(name)} | Internship Playbook</title>`);

    html = html.replace(
      '<p class="paragraph-18 w-dyn-bind-empty"></p>',
      `<p class="paragraph-18">${escapeHtml(cat)}</p>`
    );
    html = html.replace(
      '<h3 class="heading-15 w-dyn-bind-empty"></h3>',
      `<h3 class="heading-15">${escapeHtml(name)}</h3>`
    );
    html = html.replace(
      '<p class="paragraph-19 w-dyn-bind-empty"></p>',
      `<p class="paragraph-19">${escapeHtml(desc)}</p>`
    );
    html = html.replace(
      /<img[^>]*class="image-17 w-dyn-bind-empty"[^>]*>/,
      img ? `<img src="${img}" loading="lazy" width="200" alt="${escapeHtml(name)}" class="image-17">` : ''
    );
    html = html.replace(
      '<a href="#" class="pink-link link-to-resource">Link to Resource</a>',
      `<a href="${link}" target="_blank" rel="noopener" class="pink-link link-to-resource">Open Resource →</a>`
    );

    html = fixSubdirPaths(html);
    writeOutput(path.join('resources', `${slug}.html`), html);
  });
  console.log(`✓ ${resources.length} resource pages`);
}

// ── Copy static pages & assets ────────────────────────────────────────────────

function copyStaticFiles() {
  // Copy all static HTML pages (no CMS content needed)
  const staticPages = [
    'about-us.html', 'career-services.html', 'contact-us.html',
    'top-internship-picks.html', 'interview-crash-course.html', 'interview-crash-course-success.html',
    'access-denied.html', '404.html', '401.html', 'student-aid.html', 'search.html',
    'institutional-pricing.html', 'blog-and-resources.html', 'top-internship-picks-v1.html'
  ];
  staticPages.forEach(page => {
    const src = path.join(WEBFLOW, page);
    if (fs.existsSync(src)) {
      writeOutput(page, fs.readFileSync(src, 'utf8'));
    }
  });

  // Copy legal directory
  const legalDir = path.join(WEBFLOW, 'legal');
  if (fs.existsSync(legalDir)) {
    fs.readdirSync(legalDir).forEach(f => {
      writeOutput(path.join('legal', f), fs.readFileSync(path.join(legalDir, f), 'utf8'));
    });
  }

  // Copy css, js, images directories
  ['css', 'js', 'images'].forEach(dir => {
    const srcDir = path.join(WEBFLOW, dir);
    if (!fs.existsSync(srcDir)) return;
    fs.readdirSync(srcDir).forEach(f => {
      const srcFile = path.join(srcDir, f);
      const stat = fs.statSync(srcFile);
      if (stat.isFile()) {
        const outFile = path.join(OUT, dir, f);
        fs.mkdirSync(path.dirname(outFile), { recursive: true });
        fs.copyFileSync(srcFile, outFile);
      }
    });
  });
  console.log('✓ Static pages and assets copied');
}

// ── Build dashboard.html (chapter overview) ───────────────────────────────────

function buildDashboard() {
  let html = readTemplate('dashboard.html');

  const chapterCards = chapters.map(ch => {
    const firstModule = ch['First Module'] || '';
    const imgSrc = ch['Chapter Bar Background'] || '';
    const name = ch['Name'] || '';
    const modulesText = ch['Modules Text'] || '';
    return `<div role="listitem" class="collection-item-6 w-dyn-item w-col w-col-4">
  <a href="modules/${firstModule}.html" class="link-block-2 w-inline-block">
    <div class="w-layout-blockcontainer playbook-chapter w-container">
      <img src="${imgSrc}" loading="lazy" alt="${escapeHtml(name)}" class="chapter-icon">
      <div class="w-layout-blockcontainer module-text-container w-container">
        <div class="chapter-title">${escapeHtml(name)}</div>
        <div class="chapter-description">${escapeHtml(modulesText)}</div>
      </div>
    </div>
  </a>
</div>`;
  }).join('\n');

  const listStart = html.indexOf('<div class="collection-list-wrapper-4 w-dyn-list">');
  const listEnd = findClosingDiv(html, listStart);
  const newList = `<div class="collection-list-wrapper-4 w-dyn-list"><div role="list" class="collection-list-5 w-dyn-items w-row">\n${chapterCards}\n</div></div>`;
  html = html.substring(0, listStart) + newList + html.substring(listEnd + 6);

  const firstModuleSlug = chapters[0]['First Module'] || 'start-here';
  html = html.replace('href="/app/modules/start-here"', `href="modules/${firstModuleSlug}.html"`);

  writeOutput('dashboard.html', html);
  console.log('✓ dashboard.html');
}

// ── Build individual module pages ─────────────────────────────────────────────

function buildModulePages() {
  const template = readTemplate('detail_modules.html');

  function chapterBarHtml(currentChapterSlug) {
    return chapters.map(ch => {
      const firstMod = ch['First Module'] || '';
      const barText = (ch['Chapter Bar Text (with line breaks)'] || ch.Name || '');
      const isCurrent = ch.Slug === currentChapterSlug;
      const imgUrl = ch['Chapter Bar Background'] || '';
      return `<div role="listitem" class="collection-item-2 w-dyn-item w-col w-col-2">
  <a ms-code-current-chapter="${isCurrent ? '' : escapeHtml(ch.Name)}" href="${firstMod}.html" class="chapter-bar-button w-inline-block${isCurrent ? ' current-chapter' : ''}"><img src="${imgUrl}" loading="lazy" alt="${escapeHtml(ch.Name)}" class="chapter-img">
    <div class="menu_link-text chapter-title">${escapeHtml(barText)}</div>
  </a>
</div>`;
    }).join('\n');
  }

  function sidebarHtml(currentChapterSlug, currentModuleSlug) {
    const chapterSections = sections.filter(s => s.Chapter === currentChapterSlug);
    return chapterSections.map(sec => {
      const secModuleSlugs = sectionModuleSlugs[sec.Slug] || [];
      const modulesHtml = secModuleSlugs.map(modSlug => {
        const mod = moduleBySlug[modSlug];
        if (!mod) return '';
        const isCurrent = modSlug === currentModuleSlug;
        return `<div role="listitem" class="collection-item-3 w-dyn-item">
  <a href="${modSlug}.html" class="module-link${isCurrent ? ' w--current' : ''}">${escapeHtml(mod.Name)}</a>
</div>`;
      }).join('\n');
      return `<div role="listitem" class="w-dyn-item">
  <h5 class="section-title-text">${escapeHtml(sec.Name)}</h5>
  <div class="w-dyn-list"><div role="list" class="collection-list-4 w-dyn-items">
${modulesHtml}
  </div></div>
</div>`;
    }).join('\n');
  }

  allModules.forEach(mod => {
    let html = template;
    const slug = mod.Slug;
    const chapterSlug = mod.Chapter;
    const name = mod.Name || '';
    const lesson = mod.Lesson || '';
    const nextSlug = mod['Next Module'];
    const hasNext = nextSlug && nextSlug !== 'false' && nextSlug !== '';

    html = html.replace('<title></title>', `<title>${escapeHtml(name)} | Internship Playbook</title>`);

    // Apply path fixes BEFORE injecting module-specific links so module
    // relative links (same modules/ dir) are not incorrectly prefixed with ../
    html = fixSubdirPaths(html);

    // Replace chapter bar <main>
    html = html.replace(
      /<main class="collection-list-wrapper w-dyn-list">[\s\S]*?<\/main>/,
      `<main class="collection-list-wrapper w-dyn-list"><div role="list" class="collection-list-2 chapter-bar-scroll w-dyn-items w-row">\n${chapterBarHtml(chapterSlug)}\n</div></main>`
    );

    // Fill chapter icon + title in sidebar (src is ../images/2.png after fixSubdirPaths)
    const currentChapter = chapters.find(ch => ch.Slug === chapterSlug);
    const chapterName = currentChapter ? currentChapter.Name : '';
    const chapterImg = currentChapter ? (currentChapter['Chapter Bar Background'] || '') : '';

    html = html.replace(
      '<img src="../images/2.png" loading="lazy" alt="" class="image-15 w-dyn-bind-empty">',
      `<img src="${chapterImg}" loading="lazy" alt="${escapeHtml(chapterName)}" class="image-15">`
    );
    html = html.replace(
      '<h3 class="chapter-contents-title w-dyn-bind-empty"></h3>',
      `<h3 class="chapter-contents-title">${escapeHtml(chapterName)}</h3>`
    );

    // Replace sidebar sections list
    const navListStart = html.indexOf('<div class="collection-list-wrapper-2 w-dyn-list">');
    const navListEnd = findClosingDiv(html, navListStart);
    const newNavbar = `<div class="collection-list-wrapper-2 w-dyn-list"><div role="list" class="collection-list-3 w-dyn-items">\n${sidebarHtml(chapterSlug, slug)}\n</div></div>`;
    html = html.substring(0, navListStart) + newNavbar + html.substring(navListEnd + 6);

    // Fix internal links in lesson content
    const fixedLesson = lesson
      .replace(/href="\/app\/modules\/([^"/.]+)"/g, 'href="/modules/$1.html"')
      .replace(/href="\/modules\/([^"/.]+)"/g, 'href="/modules/$1.html"')
      .replace(/href="\/app\/blog\/([^"]+)"/g, 'href="/blog/$1.html"')
      .replace(/href="\/resources\/([^"]+)"/g, 'href="/resources/$1.html"');

    // Fill module title
    html = html.replace(
      '<h4 class="module-title w-dyn-bind-empty"></h4>',
      `<h4 class="module-title">${escapeHtml(name)}</h4>`
    );

    // Fill module content
    html = html.replace(
      '<article class="module-text w-dyn-bind-empty w-richtext"></article>',
      `<article class="module-text w-richtext">${fixedLesson}</article>`
    );

    // Fill next module buttons (top and bottom)
    const nextHref = hasNext ? `${nextSlug}.html` : '#';
    html = html.replace(
      '<a href="#" class="gradient-button next-module-button next-module-top-button w-button">Next Module</a>',
      hasNext ? `<a href="${nextHref}" class="gradient-button next-module-button next-module-top-button w-button">Next Module</a>` : ''
    );
    html = html.replace(
      '<a href="#" class="gradient-button next-module-button w-button">Next Module</a>',
      hasNext ? `<a href="${nextHref}" class="gradient-button next-module-button w-button">Next Module</a>` : ''
    );

    writeOutput(path.join('modules', `${slug}.html`), html);
  });
  console.log(`✓ ${allModules.length} module pages`);
}

// ── Run ───────────────────────────────────────────────────────────────────────

console.log('Building site...\n');
fs.mkdirSync(OUT, { recursive: true });

copyStaticFiles();
buildIndex();
buildBlog();
buildResources();
buildBlogPosts();
buildResourcePages();
buildDashboard();
buildModulePages();

console.log(`\n✅ Done! Output in: dist/`);
