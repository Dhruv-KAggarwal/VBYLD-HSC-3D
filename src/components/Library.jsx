/** Every finished model on this PC, newest first. */

import { useMemo, useState } from 'react';
import { Box, Plus, Search } from 'lucide-react';
import { fileUrl } from '../api.js';
import { COMPUTER } from '../options.js';

const when = (job) => {
  const at = Date.parse(job.metrics?.generatedAt || job.startedAt || '');
  return Number.isFinite(at) ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : null;
};

const facts = (job) => [
  job.metrics?.aiEstimated ? 'Partly AI' : null,
  job.mode === 'multi' && job.videoCount ? `${job.videoCount} videos` : null,
  job.metrics?.meshFaces ? `${Number(job.metrics.meshFaces).toLocaleString()} triangles` : null,
  when(job),
].filter(Boolean).join(', ');

function Card({ job, onOpen }) {
  const [broken, setBroken] = useState(false);
  const busy = job.status === 'processing';
  const failed = job.status === 'error';
  return (
    <button type="button" onClick={() => onOpen(job)} className="panel text-left overflow-hidden cursor-pointer transition-shadow hover:border-line-strong hover:shadow-lg group">
      <div className="aspect-[16/10] bg-sunken relative overflow-hidden grid place-items-center">
        {!broken && !busy && !failed
          ? <img src={fileUrl(job.id, 'poster')} alt="" loading="lazy" onError={() => setBroken(true)} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" />
          : <Box size={34} strokeWidth={1.2} className="text-line-strong" />}
        {busy && <div className="absolute inset-x-0 bottom-0 h-1.5 bg-line"><div className="h-full bg-accent working" style={{ width: `${job.progress || 0}%` }} /></div>}
      </div>
      <div className="px-3.5 py-3">
        <div className="font-medium truncate">{job.fileName || job.id}</div>
        <div className={`kicker truncate mt-0.5 ${failed ? 'text-danger' : ''}`}>
          {busy ? `Building, ${Math.round(job.progress || 0)}%` : failed ? (job.cancelled ? 'Cancelled' : 'Did not finish') : job.sample ? 'Sample, not your footage' : facts(job)}
        </div>
      </div>
    </button>
  );
}

export function Library({ jobs, ready, onOpen, onNew }) {
  const [text, setText] = useState('');
  const shown = useMemo(() => {
    const wanted = text.trim().toLowerCase();
    return wanted ? jobs.filter((j) => (j.fileName || '').toLowerCase().includes(wanted)) : jobs;
  }, [jobs, text]);
  const own = jobs.some((j) => !j.sample);
  if (!ready) return null;
  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-[1240px] mx-auto px-6 py-8">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <h1 className="text-[1.75rem] font-semibold leading-tight">{own ? 'My models' : 'Turn a video into a 3D model'}</h1>
            <p className="text-muted mt-1">{own ? `Stored on this ${COMPUTER}. Open one to look around, measure or export.` : 'Add a video to begin, or open the sample to try the viewer and measuring tools.'}</p>
          </div>
          {jobs.length > 6 && (
            <label className="relative w-64">
              <span className="sr-only">Search models</span>
              <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted" />
              <input className="field pl-8" placeholder="Search by file name" value={text} onChange={(e) => setText(e.target.value)} />
            </label>
          )}
        </div>
        <div className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(250px,1fr))]">
          {!text && (
            <button type="button" onClick={onNew} className="rounded-[10px] border-2 border-dashed border-line-strong hover:border-accent hover:bg-accent-soft transition-colors min-h-[220px] grid place-items-center cursor-pointer text-center p-6">
              <span>
                <span className="mx-auto mb-3 w-12 h-12 rounded-full bg-accent text-white grid place-items-center"><Plus size={24} /></span>
                <span className="font-semibold block">New model</span>
                <span className="kicker">from a drone or phone video</span>
              </span>
            </button>
          )}
          {shown.map((job) => <Card key={job.id} job={job} onOpen={onOpen} />)}
        </div>
        {text && !shown.length && <p className="text-muted">No model has “{text}” in its name.</p>}
      </div>
    </div>
  );
}
