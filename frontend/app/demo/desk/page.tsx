/**
 * Local-only view of the desk preview that appears on the demo's end screen.
 *
 * That screen is behind a Clerk sign-in and a finished demo run, which makes
 * the component tedious to look at while it is being designed. This renders it
 * on its own and returns a 404 in production, so it cannot leak into the site.
 */
import { notFound } from 'next/navigation';

import DeskPreview from '../DeskPreview';
import '@/components/home/home.css';
import '@/components/app/app.css';
import '../demo.css';

export default function DeskPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound();
  return (
    <div className="v2 v2-light dm-root">
      <main className="dm-main">
        <section className="dm-desk" style={{ marginTop: 0 }}>
          <h2 className="v2-h2">And this is the other side of it.</h2>
          <p className="v2-muted v2-gap">What the person at your sound desk sees during a service.</p>
          <DeskPreview />
        </section>
      </main>
    </div>
  );
}
