'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import Nav from '@/components/Nav';
import { documents as api, Document } from '@/lib/api';
import { isLoggedIn } from '@/lib/auth';

export default function DocumentsPage() {
  const router = useRouter();
  const [docs, setDocs] = useState<Document[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pollRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (!isLoggedIn()) { router.replace('/login'); return; }
    loadDocs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDocs = useCallback(async () => {
    try {
      const list = await api.list();
      setDocs(list);
      // Poll while any document is processing
      if (list.some((d) => d.status === 'processing')) {
        pollRef.current = setTimeout(loadDocs, 2000);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => () => { if (pollRef.current) clearTimeout(pollRef.current); }, []);

  async function handleFiles(files: FileList) {
    setError('');
    const pdf = Array.from(files).find((f) => f.type === 'application/pdf');
    if (!pdf) { setError('Only PDF files are accepted'); return; }
    if (pdf.size > 50 * 1024 * 1024) { setError('File must be under 50MB'); return; }

    setUploading(true);
    try {
      const doc = await api.upload(pdf);
      setDocs((prev) => {
        // Replace if same filename exists (versioning)
        const without = prev.filter((d) => d.original_filename !== doc.original_filename);
        return [doc, ...without];
      });
      // Start polling
      pollRef.current = setTimeout(loadDocs, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleDelete(id: string) {
    try {
      await api.delete(id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
    } catch {
      setError('Delete failed');
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Nav />
      <main className="flex-1 max-w-3xl mx-auto w-full px-4 py-8 space-y-6">
        <div>
          <h2 className="text-lg font-semibold text-white mb-1">Your Documents</h2>
          <p className="text-sm text-gray-400">Upload PDFs to chat with them. Each user&apos;s documents are private.</p>
        </div>

        {/* Upload zone */}
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOver(false);
            if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-xl p-10 text-center cursor-pointer transition-colors ${
            dragOver
              ? 'border-indigo-500 bg-indigo-900/20'
              : 'border-gray-700 hover:border-gray-600 bg-gray-900/40'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            className="hidden"
            onChange={(e) => { if (e.target.files?.length) handleFiles(e.target.files); }}
          />
          {uploading ? (
            <p className="text-gray-400">Uploading...</p>
          ) : (
            <>
              <p className="text-gray-300 font-medium">Drop a PDF here or click to browse</p>
              <p className="text-gray-500 text-sm mt-1">Max 50MB · Uploading a file with the same name replaces the old version</p>
            </>
          )}
        </div>

        {error && (
          <p className="text-sm text-red-400 bg-red-900/20 border border-red-800 rounded-lg px-3 py-2">
            {error}
          </p>
        )}

        {/* Document list */}
        {docs.length === 0 ? (
          <p className="text-center text-gray-500 py-8">No documents yet. Upload a PDF to get started.</p>
        ) : (
          <ul className="space-y-2">
            {docs.map((doc) => (
              <li
                key={doc.id}
                className="flex items-center gap-3 p-3 bg-gray-900 border border-gray-800 rounded-lg"
              >
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{doc.original_filename}</p>
                  <p className="text-xs text-gray-500 mt-0.5">
                    {doc.page_count ? `${doc.page_count} pages · ` : ''}
                    {new Date(doc.created_at).toLocaleDateString()}
                  </p>
                  {doc.error_message && (
                    <p className="text-xs text-red-400 mt-0.5">{doc.error_message}</p>
                  )}
                </div>

                <StatusBadge status={doc.status} />

                <button
                  onClick={() => handleDelete(doc.id)}
                  className="text-gray-500 hover:text-red-400 transition-colors p-1 rounded"
                  title="Delete document"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}

        {docs.some((d) => d.status === 'ready') && (
          <div className="text-center pt-2">
            <button
              onClick={() => router.push('/chat')}
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg transition-colors"
            >
              Start chatting
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
              </svg>
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

function StatusBadge({ status }: { status: Document['status'] }) {
  if (status === 'processing') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-yellow-400 bg-yellow-900/20 border border-yellow-800/50 rounded-full px-2.5 py-0.5">
        <span className="w-1.5 h-1.5 rounded-full bg-yellow-400 animate-pulse" />
        Processing
      </span>
    );
  }
  if (status === 'ready') {
    return (
      <span className="flex items-center gap-1.5 text-xs text-green-400 bg-green-900/20 border border-green-800/50 rounded-full px-2.5 py-0.5">
        <span className="w-1.5 h-1.5 rounded-full bg-green-400" />
        Ready
      </span>
    );
  }
  return (
    <span className="flex items-center gap-1.5 text-xs text-red-400 bg-red-900/20 border border-red-800/50 rounded-full px-2.5 py-0.5">
      <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
      Error
    </span>
  );
}
