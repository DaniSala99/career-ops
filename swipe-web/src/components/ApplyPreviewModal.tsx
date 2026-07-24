import { useEffect, useState } from 'react';
import { fetchApplyScreenshotUrl } from '../lib/queries';
import type { ApplyPreviewReport } from '../lib/queries';

interface Props {
  company: string;
  report: ApplyPreviewReport;
  applicationId: string;
  onClose: () => void;
}

/**
 * Fase 7's review screen (server/DECISIONS.md D9: "compile + preview, never
 * submit"). Shows the real form screenshot (filled fields visible) plus a
 * field-by-field breakdown of what was filled vs. left for the user to
 * complete themselves. Deliberately has NO submit/confirm action anywhere —
 * the actual application is always sent by the user, on the real site,
 * outside this app.
 */
export function ApplyPreviewModal({ company, report, applicationId, onClose }: Props) {
  const [screenshotUrl, setScreenshotUrl] = useState<string | null>(null);

  useEffect(() => {
    let revoke: string | null = null;
    fetchApplyScreenshotUrl(applicationId).then((url) => { revoke = url; setScreenshotUrl(url); }).catch(() => {});
    return () => { if (revoke) URL.revokeObjectURL(revoke); };
  }, [applicationId]);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel diff-modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>Anteprima candidatura — {company}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
        </div>
        <div className="modal-body">
          <p className="apply-preview-note">
            ⚠️ Questa è solo un'anteprima — <strong>nessuna candidatura è stata inviata</strong>.
            Rivedi i campi sotto, completa quelli mancanti, poi vai tu stesso sul sito reale
            (<a href={report.formUrl} target="_blank" rel="noreferrer">{report.formUrl}</a>) per inviarla.
          </p>
          {screenshotUrl && <img src={screenshotUrl} alt="Screenshot del modulo compilato" className="apply-preview-screenshot" />}
          <h4>Campi ({report.filledCount} compilati, {report.skippedCount} da completare a mano)</h4>
          <table className="apply-preview-table">
            <tbody>
              {report.fields.map((f) => (
                <tr key={f.index} className={f.action === 'skip' ? 'apply-field-skip' : 'apply-field-filled'}>
                  <td>{f.label}</td>
                  <td>{f.action === 'skip' ? f.reason : (f.action === 'file' ? '📎 allegato' : f.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
