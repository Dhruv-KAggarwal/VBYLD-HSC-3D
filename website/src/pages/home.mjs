import { readFileSync } from 'node:fs';
import { FACTS, PRICE, SITE } from '../facts.mjs';
import { closing, faq, faqSchema } from '../layout.mjs';
import { plans } from '../plans.mjs';

const pick = JSON.parse(readFileSync(new URL('../pick.json', import.meta.url), 'utf8'));
const [cx, cy] = [pick.click[0] * pick.width, pick.click[1] * pick.height];

const ACTS = [
  ['It finds where the camera was', 'Skyforge picks the sharpest frames and works out the exact spot each one was taken from. Orange lines are the three real flights over this campus.', 25],
  ['It measures the scene in points', 'Every spot seen from two or more places gets a position in space. This is measurement, not guesswork.', 50],
  ['It turns the points into a surface', 'Walls, roofs and ground close up into one mesh you can measure, cut and export.', 75],
  ['It paints on the real pixels', 'The colour comes straight from your own frames. This model came from three ordinary drone clips, and nobody modelled any of it by hand.', 100],
];
const KINDS = [
  ['Drone flight', 'Land, roads and buildings, to scale from your flight height.', 'M3 7h6M15 7h6M6 7v3l4 2M18 7v3l-4 2M9 12h6v4H9zM10 16l-2 4M14 16l2 4'],
  ['Object', 'A product, statue, vehicle or chair, with the background removed.', 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9'],
  ['Person', 'Someone standing still while you walk around them.', 'M12 4a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zM5 21c0-4 3-7 7-7s7 3 7 7'],
  ['Building or street', 'Filmed on foot. Enter one known height and the rest is to scale.', 'M4 21V6l8-3v18M12 9h8v12M7 9h2M7 13h2M7 17h2M15 13h2M15 17h2M2 21h20'],
  ['Room', 'Interiors, shops and stage sets, filmed moving sideways.', 'M4 12V9a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v3M3 12a2 2 0 0 1 4 0v3h10v-3a2 2 0 0 1 4 0v6H3zM6 18v2M18 18v2'],
];
const QUESTIONS = [
  ['How do I turn drone footage into a 3D model?', 'Fly slow, overlapping passes with the camera tilted down 30 to 45 degrees. Open the clip in Skyforge, enter your flight height and press Build. It finds the camera path, measures the scene and paints the surface from your own frames.'],
  ['Is my video uploaded anywhere?', 'No. Building happens on your PC. Skyforge goes online to download its engines once, and to fetch satellite pictures if you ask for them.'],
  ['How long does it take?', `On a laptop with an RTX 4060 (8 GB), a one-minute drone clip on the Balanced setting took about ${FACTS.balancedMinutes} minutes. The campus on this page, three clips on the most detailed setting, took ${FACTS.detailedMinutes} minutes.`],
  ['Will I see the sides of buildings?', 'Yes, where the camera saw them. Tilt the camera and circle anything you care about. Skyforge can estimate sides that were never filmed, and always labels them as estimates.'],
  ['Can I scan a person?', 'Yes, if they hold still while you walk all the way around them. Ask their permission first. A clip filmed from one spot does not show enough sides for a measured model, and Skyforge tells you so.'],
  ['Does it work without an NVIDIA graphics card?', 'You can open the sample, look around and measure on any Windows PC. Building a model needs an NVIDIA card with 6 GB of memory or more.'],
  ['Why does Windows warn me about the installer?', 'The installer is not code-signed yet, so Windows does not recognise the publisher. Only install a copy you downloaded from this site.'],
  ['Is there a Mac version?', 'Not today. The engines need an NVIDIA graphics card, which Macs do not have.'],
];

export default {
  path: '/',
  title: 'Drone to 3D: turn video into a 3D model | Skyforge',
  description: 'Turn drone or phone video into a textured, measurable 3D model on your own Windows PC. Pick one object or map a whole site. Free for students.',
  schema: [
    {
      '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Skyforge', operatingSystem: 'Windows 10, Windows 11',
      applicationCategory: 'MultimediaApplication', applicationSubCategory: 'Photogrammetry software', url: `${SITE}/`, image: `${SITE}/media/share.jpg`, screenshot: `${SITE}/media/app.jpg`,
      description: 'Turns drone and phone video into textured, measurable 3D models on a Windows PC.',
      featureList: ['Drone video to 3D model', 'Phone video to 3D model', 'Pick a single object or person', 'Distance, height and area measuring', 'Satellite before and after comparison', 'GLB and PLY export'],
      offers: [
        { '@type': 'Offer', name: 'Student', price: '0', priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Professional, monthly', price: String(PRICE.month), priceCurrency: 'USD' },
        { '@type': 'Offer', name: 'Professional, yearly', price: String(PRICE.year), priceCurrency: 'USD' },
      ],
    },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Skyforge', url: `${SITE}/` },
    faqSchema(QUESTIONS),
  ],
  body: `
<div class="journey">
  <div class="stage"><img class="poster" src="/media/campus-poster.jpg" alt="Aerial view of a university campus rebuilt in 3D from drone video" fetchpriority="high" width="1280" height="720"><canvas aria-hidden="true"></canvas></div>
  <div class="words">
    <section class="hero"><div class="wrap">
      <h1>Turn drone video into 3D</h1>
      <div class="side">
        <p class="lead">Fly over a site, or walk around an object with your phone. Skyforge builds a textured 3D model you can measure, on your own PC.</p>
        <div class="actions"><a class="btn" href="/download">Download for Windows</a><a class="btn ghost" href="#how">See how it works</a></div>
      </div>
    </div></section>
    ${ACTS.map(([title, text, to], i) => `<section class="act"${i ? '' : ' id="how"'}><div class="wrap"><div class="card"><h2>${title}</h2><p>${text}</p><div class="bar" style="--to:${to}%"><i></i></div></div></div></section>`).join('')}
  </div>
</div>

<section class="band"><div class="wrap">
  <div class="head rise"><h2>The video on one side, the model on the other</h2><p class="lead">Drag across the picture. One half is a frame from the drone, the other is the 3D model seen from the same spot.</p></div>
  <div class="compare rise"><img src="/media/compare-model.jpg" alt="The finished 3D model of the campus" loading="lazy" width="1600" height="893"><img class="over" src="/media/compare-video.jpg" alt="The original drone frame from the same position" loading="lazy" width="1600" height="893"><div class="line"></div><span style="left:14px">Drone video</span><span style="right:14px">3D model</span><input type="range" min="0" max="100" value="50" aria-label="Compare the video with the model"></div>
  <dl class="figures rise">
    <div><dt>Frames placed</dt><dd>${FACTS.frames}</dd></div><div><dt>Area covered</dt><dd>${FACTS.area}</dd></div><div><dt>Triangles</dt><dd>${FACTS.triangles}</dd></div><div><dt>Agreement with satellite</dt><dd>${FACTS.satellite}</dd></div>
  </dl>
  <p class="fine">Measured on this campus model, built on a laptop with an RTX 4060 (8 GB). The satellite figure is the average difference over five landmarks after correcting the model's size.</p>
</div></section>

<section class="band night" id="one-thing"><div class="wrap split wide">
  <div class="pick rise" role="img" aria-label="A click on one building in a drone frame, and the outline Skyforge draws around it"><img src="/media/compare-video.jpg" alt="" loading="lazy" width="1600" height="893">
    <svg viewBox="0 0 ${pick.width} ${pick.height}" preserveAspectRatio="none" aria-hidden="true"><path class="veil" fill-rule="evenodd" d="M0 0H${pick.width}V${pick.height}H0Z${pick.d}"/><path class="edge" pathLength="1" d="${pick.d}"/><g transform="translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(.9)"><path class="hand" d="M0 0v19l4.6-4.3 3 7 3.4-1.5-3-6.8 6.2-.5z" fill="#fff" stroke="#131a21" stroke-width="1.3"/></g></svg></div>
  <div class="stack rise"><h2>Want only one thing? Click it</h2><p class="lead">Skyforge asks what you want from the video. Pause, click the building, the statue or the person, and it follows that shape through every frame. Everything else is left out of the model.</p><p class="fine">The outline shown here is what the app drew from a single click on this frame.</p></div>
</div></section>

<section class="band"><div class="wrap">
  <div class="head rise"><h2>Tell it what you filmed</h2><p class="lead">A flight over a town and a walk around a chair need different handling, so that is the first thing it asks.</p></div>
  <ul class="kinds">${KINDS.map(([name, text, icon], i) => `<li class="rise" style="--i:${i}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg><h3>${name}</h3><p>${text}</p></li>`).join('')}</ul>
</div></section>

<section class="band wash"><div class="wrap split wide">
  <img class="shot rise" src="/media/app.jpg" alt="The Skyforge window with the campus model open and its tools on the left" loading="lazy" width="1600" height="888">
  <div class="stack rise"><h2>Open it and get to work</h2><ul class="ticks">
    <li>Orbit, fly or walk through the model</li><li>Measure distances, heights and areas</li><li>See which surfaces the footage really supports, and which are weak</li><li>Lay dated satellite pictures over the same ground for a before and after</li><li>Repair the mesh, or make a lighter copy for phones and the web</li><li>Export a turntable video for people without 3D software</li></ul></div>
</div></section>

<section class="band"><div class="wrap">
  <div class="head rise"><h2>Files you can use anywhere</h2></div>
  <div class="scroll rise"><table class="stacked"><thead><tr><th>You get</th><th>As</th><th>For</th></tr></thead><tbody>
    <tr><td>Textured model</td><td>GLB</td><td>Blender, Unity, Unreal and web viewers</td></tr><tr><td>Point cloud</td><td>PLY</td><td>CloudCompare and survey tools; only what was measured</td></tr><tr><td>Mesh without texture</td><td>PLY</td><td>Cleaning up and 3D printing</td></tr><tr><td>Terrain and map picture</td><td>GLB, PNG</td><td>Site plans seen from above</td></tr><tr><td>Turntable video</td><td>MP4</td><td>Clients and social posts</td></tr><tr><td>Report</td><td>MD, JSON</td><td>Timings, quality figures and stated limits</td></tr>
  </tbody></table></div>
  <p class="fine" style="margin-top:22px">Distances are as good as the height you enter. Skyforge is for planning, inspection and visual work. It does not replace a certified land survey.</p>
</div></section>

<section class="band wash" id="pricing"><div class="wrap"><div class="head rise"><h2>Free for students. ${'$'}${PRICE.month} a month for work.</h2></div>${plans()}</div></section>

<section class="band" id="requirements"><div class="wrap split">
  <div class="stack rise"><h2>Check your PC first</h2><p class="lead">Building 3D from video is heavy work for a graphics card. Skyforge checks yours when it opens and says so if it will not manage.</p></div>
  <ul class="ticks rise"><li>Windows 10 or 11, 64-bit</li><li>NVIDIA graphics card with 6 GB of memory (8 GB recommended)</li><li>16 GB of system memory (24 GB for the most detailed setting)</li><li>30 GB of free disk space per project</li></ul>
</div></section>

<section class="band wash"><div class="wrap split" style="align-items:start"><h2 class="rise">Questions people ask</h2>${faq(QUESTIONS)}</div></section>
${closing()}`,
};
