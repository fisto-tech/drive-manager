import { useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import '@google/model-viewer';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import {
  ArrowLeft,
  Box,
  Download,
  File as FileIcon,
  FileArchive,
  FileCode,
  FileImage,
  FileText,
  Folder,
  Loader2,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { api } from './api';
import heic2any from 'heic2any';

const THREE_EXTS = /\.(glb|gltf|obj|stl|fbx)$/i;
const IMAGE_EXTS = /\.(png|jpe?g|webp|gif|svg|bmp|heic|heif)$/i;
const VIDEO_EXTS = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO_EXTS = /\.(mp3|wav|ogg|m4a)$/i;
const TEXT_EXTS = /\.(txt|json|csv|md|js|jsx|ts|tsx|css|html|php|py|xml|log|yml|yaml|sql|env)$/i;

function formatBytes(bytes) {
  if (!bytes || bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function getPreviewKind(name = '', mime = '') {
  const lower = name.toLowerCase();
  if (lower.endsWith('.zip') || mime.includes('zip')) return 'zip';
  if (THREE_EXTS.test(lower)) return '3d';
  if (mime.startsWith('image/') || IMAGE_EXTS.test(lower)) return 'image';
  if (mime === 'application/pdf' || lower.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('video/') || VIDEO_EXTS.test(lower)) return 'video';
  if (mime.startsWith('audio/') || AUDIO_EXTS.test(lower)) return 'audio';
  if (mime.startsWith('text/') || TEXT_EXTS.test(lower)) return 'text';
  if (lower.endsWith('.odt') || mime === 'application/vnd.oasis.opendocument.text') return 'odt';
  return 'unsupported';
}

function OdtPreview({ url }) {
  const [paragraphs, setParagraphs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load ODT file');
        return res.arrayBuffer();
      })
      .then((buf) => JSZip.loadAsync(buf))
      .then((zip) => {
        const contentFile = zip.file('content.xml');
        if (!contentFile) throw new Error('Invalid ODT document');
        return contentFile.async('string');
      })
      .then((xmlStr) => {
        if (cancelled) return;
        const doc = new DOMParser().parseFromString(xmlStr, 'text/xml');
        const nodes = doc.querySelectorAll('p, h');
        const list = [];
        nodes.forEach((n) => {
          const tag = n.localName;
          const text = n.textContent || '';
          if (text.trim() !== '' || tag === 'p') {
            list.push({ isHeading: tag === 'h', text });
          }
        });
        setParagraphs(list);
      })
      .catch((err) => {
        if (!cancelled) setError(err.message || 'Could not preview ODT file.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [url]);

  if (loading) return <div style={{ color: '#64748b', padding: 24 }}>Loading ODT preview...</div>;
  if (error) return <div style={{ color: '#dc2626', padding: 24 }}>{error}</div>;

  return (
    <div
      style={{
        width: '100%',
        maxHeight: '70vh',
        overflowY: 'auto',
        background: '#fff',
        padding: '24px 32px',
        borderRadius: 8,
        border: '1px solid var(--border)',
        textAlign: 'left',
        lineHeight: 1.6,
        color: '#1e293b',
      }}
    >
      {paragraphs.length === 0 ? (
        <div style={{ color: '#64748b' }}>Empty document.</div>
      ) : (
        paragraphs.map((p, i) =>
          p.isHeading ? (
            <h3 key={i} style={{ margin: '14px 0 6px', fontSize: 16, fontWeight: 700 }}>
              {p.text}
            </h3>
          ) : (
            <p key={i} style={{ margin: '0 0 10px', fontSize: 14, minHeight: 14 }}>
              {p.text}
            </p>
          )
        )
      )}
    </div>
  );
}

function VideoPreview({ url, downloadUrl, fileName }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  if (failed) {
    return (
      <div style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>
        <p style={{ marginBottom: 14 }}>
          {fileName.toLowerCase().endsWith('.mov')
            ? 'This .mov video cannot be played in this browser. Kindly download it to preview.'
            : 'This video format cannot be played in this browser. Kindly download it to preview.'}
        </p>
        <a className="btn btn-primary" style={{ textDecoration: 'none' }} href={downloadUrl}>
          <Download size={15} /> Download File
        </a>
      </div>
    );
  }

  return (
    <video
      src={url}
      controls
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        if (v.videoWidth === 0 || v.videoHeight === 0) {
          setFailed(true);
        }
      }}
      onError={() => setFailed(true)}
      style={{ maxWidth: '100%', maxHeight: '70vh', borderRadius: 8 }}
    />
  );
}

function HeicImagePreview({ url, thumbnailLink, alt }) {
  const [objectUrl, setObjectUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let createdUrl = '';
    setLoading(true);
    setError('');

    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error('Failed to load HEIC image');
        return res.blob();
      })
      .then((blob) => heic2any({ blob, toType: 'image/jpeg', quality: 0.9 }))
      .then((converted) => {
        if (cancelled) return;
        const outBlob = Array.isArray(converted) ? converted[0] : converted;
        createdUrl = URL.createObjectURL(outBlob);
        setObjectUrl(createdUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        if (thumbnailLink) {
          setObjectUrl(thumbnailLink.replace(/=s\d+$/, '=s1600'));
        } else {
          setError(err.message || 'Could not preview HEIC image.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [url, thumbnailLink]);

  if (loading) return <div style={{ color: '#64748b', padding: 24 }}>Converting HEIC preview...</div>;
  if (error) return <div style={{ color: '#dc2626', padding: 24 }}>{error}</div>;
  return <img src={objectUrl} alt={alt} referrerPolicy="no-referrer" />;
}

function GoogleModelViewer({ url, fileName }) {
  const mvRef = useRef(null);
  const [blobUrl, setBlobUrl] = useState(url.startsWith('blob:') ? url : '');
  const [loading, setLoading] = useState(!url.startsWith('blob:'));
  const [error, setError] = useState('');
  const [autoRotate, setAutoRotate] = useState(true);

  useEffect(() => {
    if (url.startsWith('blob:')) {
      setBlobUrl(url);
      setLoading(false);
      return;
    }

    let active = true;
    let createdUrl = '';
    setLoading(true);
    setError('');

    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to fetch 3D model (${res.status})`);
        return res.blob();
      })
      .then((blob) => {
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setBlobUrl(createdUrl);
        setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(err.message || 'Could not load 3D model.');
          setLoading(false);
        }
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [url]);

  return (
    <div style={{ width: '100%', position: 'relative' }}>
      <div
        style={{
          width: '100%',
          height: 460,
          borderRadius: 8,
          overflow: 'hidden',
          border: '1px solid var(--border)',
          background: '#f1f5f9',
          position: 'relative',
        }}
      >
        {blobUrl && (
          <model-viewer
            ref={mvRef}
            src={blobUrl}
            alt={fileName}
            camera-controls
            auto-rotate={autoRotate ? '' : undefined}
            shadow-intensity="1"
            touch-action="pan-y"
            ar
            style={{ width: '100%', height: '100%', backgroundColor: '#f1f5f9' }}
          />
        )}
        {loading && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(241, 245, 249, 0.9)',
              color: '#475569',
              fontSize: 13,
              gap: 8,
            }}
          >
            <Loader2 size={22} className="spin" />
            <span>Loading 3D model...</span>
          </div>
        )}
        {error && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: '#fef2f2',
              color: '#dc2626',
              fontSize: 13,
              padding: 20,
            }}
          >
            {error}
          </div>
        )}
      </div>

      {!loading && !error && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 10,
            fontSize: 12,
            color: '#64748b',
          }}
        >
          <span>Drag to rotate · Scroll to zoom · Right-drag to pan</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`btn ${autoRotate ? 'btn-primary' : 'btn-secondary'}`}
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => setAutoRotate((v) => !v)}
            >
              Auto-rotate
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => {
                if (mvRef.current) {
                  mvRef.current.cameraOrbit = 'auto auto auto';
                  mvRef.current.cameraTarget = 'auto auto auto';
                }
              }}
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Model3DViewer({ url, fileName }) {
  const isGltf = /\.(glb|gltf)$/i.test(fileName);
  if (isGltf) {
    return <GoogleModelViewer url={url} fileName={fileName} />;
  }
  return <ThreeViewer url={url} fileName={fileName} />;
}

function ThreeViewer({ url, fileName }) {
  const mountRef = useRef(null);
  const controlsRef = useRef(null);
  const cameraRef = useRef(null);
  const modelRef = useRef(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [wireframe, setWireframe] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let disposed = false;
    let frameId = 0;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#f1f5f9');

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 460;

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.01, 2000);
    camera.position.set(3, 2.2, 3.5);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 1.6;
    controlsRef.current = controls;

    // Studio Lighting
    const hemi = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 1.35);
    scene.add(hemi);
    const dir1 = new THREE.DirectionalLight(0xffffff, 1.4);
    dir1.position.set(5, 8, 6);
    scene.add(dir1);
    const dir2 = new THREE.DirectionalLight(0xe2e8f0, 0.7);
    dir2.position.set(-5, -2, -4);
    scene.add(dir2);

    const grid = new THREE.GridHelper(8, 16, 0xcbd5e1, 0xe2e8f0);
    scene.add(grid);

    const ext = fileName.split('.').pop()?.toLowerCase() || '';

    async function loadModel() {
      try {
        setLoading(true);
        setError('');
        const res = await fetch(url, { credentials: 'include' });
        if (!res.ok) throw new Error(`Failed to fetch 3D model (${res.status})`);
        const buffer = await res.arrayBuffer();
        if (disposed) return;

        let rootObj = null;
        if (ext === 'glb' || ext === 'gltf') {
          const loader = new GLTFLoader();
          const gltf = await new Promise((resolve, reject) =>
            loader.parse(buffer, '', resolve, reject)
          );
          rootObj = gltf.scene;
        } else if (ext === 'obj') {
          const text = new TextDecoder().decode(buffer);
          rootObj = new OBJLoader().parse(text);
        } else if (ext === 'stl') {
          const geom = new STLLoader().parse(buffer);
          const mat = new THREE.MeshStandardMaterial({
            color: 0x60a5fa,
            roughness: 0.45,
            metalness: 0.15,
          });
          rootObj = new THREE.Mesh(geom, mat);
        } else if (ext === 'fbx') {
          rootObj = new FBXLoader().parse(buffer, '');
        }

        if (!rootObj || disposed) return;

        // Normalize scale & center on grid
        const box = new THREE.Box3().setFromObject(rootObj);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.y, size.z) || 1;
        const scale = 2.6 / maxDim;
        rootObj.scale.setScalar(scale);

        const scaledBox = new THREE.Box3().setFromObject(rootObj);
        const scaledCenter = new THREE.Vector3();
        scaledBox.getCenter(scaledCenter);
        rootObj.position.sub(scaledCenter);
        rootObj.position.y += (scaledBox.max.y - scaledBox.min.y) / 2;

        modelRef.current = rootObj;
        scene.add(rootObj);
        setLoading(false);
      } catch (err) {
        if (!disposed) {
          setError(err.message || 'Could not render 3D model.');
          setLoading(false);
        }
      }
    }

    loadModel();

    function animate() {
      if (disposed) return;
      frameId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    }
    animate();

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 460;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener('resize', onResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      window.removeEventListener('resize', onResize);
      controls.dispose();
      renderer.dispose();
    };
  }, [url, fileName]);

  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.autoRotate = autoRotate;
    }
  }, [autoRotate]);

  useEffect(() => {
    if (!modelRef.current) return;
    modelRef.current.traverse((child) => {
      if (child.isMesh && child.material) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        mats.forEach((m) => {
          m.wireframe = wireframe;
        });
      }
    });
  }, [wireframe]);

  return (
    <div style={{ width: '100%', position: 'relative' }}>
      <div
        ref={mountRef}
        style={{
          width: '100%',
          height: 460,
          borderRadius: 8,
          overflow: 'hidden',
          border: '1px solid var(--border)',
        }}
      />
      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'rgba(241, 245, 249, 0.85)',
            color: '#475569',
            fontSize: 13,
            gap: 8,
          }}
        >
          <Loader2 size={22} className="spin" />
          <span>Loading 3D model...</span>
        </div>
      )}
      {error && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#fef2f2',
            color: '#dc2626',
            fontSize: 13,
            padding: 20,
          }}
        >
          {error}
        </div>
      )}
      {!loading && !error && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginTop: 10,
            fontSize: 12,
            color: '#64748b',
          }}
        >
          <span>Drag to rotate · Scroll to zoom · Right-drag to pan</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`btn ${autoRotate ? 'btn-primary' : 'btn-secondary'}`}
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => setAutoRotate((v) => !v)}
            >
              Auto-rotate
            </button>
            <button
              type="button"
              className={`btn ${wireframe ? 'btn-primary' : 'btn-secondary'}`}
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => setWireframe((v) => !v)}
            >
              Wireframe
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ padding: '4px 10px', fontSize: 12 }}
              onClick={() => {
                if (cameraRef.current && controlsRef.current) {
                  cameraRef.current.position.set(3, 2.2, 3.5);
                  controlsRef.current.target.set(0, 0.5, 0);
                  controlsRef.current.update();
                }
              }}
            >
              <RotateCcw size={13} /> Reset
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function TextViewer({ url, fileId = null, onSaved = null }) {
  const [content, setContent] = useState('');
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load file (${res.status})`);
        return res.text();
      })
      .then((txt) => {
        if (active) {
          setContent(txt.slice(0, 200000));
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err.message);
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [url]);

  if (loading) {
    return (
      <div
        style={{
          padding: 40,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          color: '#64748b',
          fontSize: 13,
        }}
      >
        <Loader2 size={20} className="spin" />
        <span>Loading content...</span>
      </div>
    );
  }
  if (error) {
    return <div style={{ color: '#dc2626', fontSize: 13 }}>{error}</div>;
  }

  const handleSave = async () => {
    if (!fileId) return;
    setSaving(true);
    setSaveError('');
    try {
      await api.updateFileContent(fileId, draft);
      setContent(draft);
      setEditing(false);
      onSaved?.();
    } catch (err) {
      setSaveError(err.message || 'Failed to save file.');
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, color: '#64748b' }}>Editing text file</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-outline"
              onClick={() => {
                setEditing(false);
                setSaveError('');
              }}
              disabled={saving}
            >
              Cancel
            </button>
            <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
        {saveError && <div style={{ color: '#dc2626', fontSize: 12 }}>{saveError}</div>}
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          style={{
            width: '100%',
            minHeight: 220,
            height: '50vh',
            maxHeight: '55vh',
            padding: 14,
            borderRadius: 8,
            border: '1px solid var(--border)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            fontSize: 13,
            lineHeight: 1.5,
            resize: 'vertical',
            outline: 'none',
          }}
        />
      </div>
    );
  }

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
      {fileId && (
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            className="btn btn-outline"
            onClick={() => {
              setDraft(content);
              setSaveError('');
              setEditing(true);
            }}
          >
            Edit
          </button>
        </div>
      )}
    <pre
      style={{
        width: '100%',
        maxHeight: '65vh',
        overflow: 'auto',
        background: '#0f172a',
        color: '#e2e8f0',
        padding: 16,
        borderRadius: 8,
        fontSize: 12,
        lineHeight: 1.55,
        textAlign: 'left',
        margin: 0,
      }}
    >
      {content}
    </pre>
    </div>
  );
}

function ZipViewer({ url }) {
  const [entries, setEntries] = useState([]);
  const [zipInstance, setZipInstance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [activeEntry, setActiveEntry] = useState(null); // { name, blobUrl, kind }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    fetch(url, { credentials: 'include' })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load ZIP (${res.status})`);
        return res.arrayBuffer();
      })
      .then((buf) => JSZip.loadAsync(buf))
      .then((zip) => {
        if (!active) return;
        setZipInstance(zip);
        const list = [];
        zip.forEach((relativePath, zipEntry) => {
          list.push({
            name: relativePath,
            dir: zipEntry.dir,
            size: zipEntry._data?.uncompressedSize || 0,
            date: zipEntry.date,
          });
        });
        list.sort((a, b) => {
          if (a.dir !== b.dir) return a.dir ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        setEntries(list);
        setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(err.message || 'Unable to inspect ZIP archive.');
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [url]);

  useEffect(() => {
    return () => {
      if (activeEntry?.blobUrl) {
        URL.revokeObjectURL(activeEntry.blobUrl);
      }
    };
  }, [activeEntry]);

  async function openZipEntry(entry) {
    if (!zipInstance || entry.dir) return;
    const blob = await zipInstance.file(entry.name).async('blob');
    const blobUrl = URL.createObjectURL(blob);
    const kind = getPreviewKind(entry.name, blob.type);
    if (kind === 'unsupported') {
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = entry.name.split('/').pop() || 'file';
      a.click();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
      return;
    }
    setActiveEntry({ name: entry.name, blobUrl, kind });
  }

  async function downloadZipEntry(entry, e) {
    e.stopPropagation();
    if (!zipInstance || entry.dir) return;
    const blob = await zipInstance.file(entry.name).async('blob');
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = entry.name.split('/').pop() || 'file';
    a.click();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);
  }

  if (loading) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: '#64748b', fontSize: 13 }}>
        <Loader2 size={22} className="spin" style={{ marginBottom: 8 }} />
        <div>Inspecting ZIP archive...</div>
      </div>
    );
  }

  if (error) {
    return <div style={{ color: '#dc2626', fontSize: 13 }}>{error}</div>;
  }

  const handleSave = async () => {
    if (!fileId) return;
    setSaving(true);
    setSaveError('');
    try {
      await api.updateFileContent(fileId, draft);
      setContent(draft);
      setEditing(false);
      onSaved?.();
    } catch (err) {
      setSaveError(err.message || 'Failed to save file.');
    } finally {
      setSaving(false);
    }
  };

  if (editing) {
    return (
      <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, color: '#64748b' }}>Editing text file</span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="btn btn-outline"
              onClick={() => {
                setEditing(false);
                setSaveError('');
              }}
              disabled={saving}
            >
              Cancel
            </button>
            <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
        {saveError && <div style={{ color: '#dc2626', fontSize: 12 }}>{saveError}</div>}
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          style={{
            width: '100%',
            minHeight: 220,
            height: '50vh',
            maxHeight: '55vh',
            padding: 14,
            borderRadius: 8,
            border: '1px solid var(--border)',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
            fontSize: 13,
            lineHeight: 1.5,
            resize: 'vertical',
            outline: 'none',
          }}
        />
      </div>
    );
  }

  if (activeEntry) {
    return (
      <div style={{ width: '100%' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 12,
          }}
        >
          <button
            type="button"
            className="btn btn-secondary"
            style={{ padding: '5px 10px', fontSize: 12 }}
            onClick={() => setActiveEntry(null)}
          >
            <ArrowLeft size={14} /> Back to ZIP ({entries.length} items)
          </button>
          <span style={{ fontSize: 12, color: '#475569', fontWeight: 500 }}>
            {activeEntry.name}
          </span>
          <a
            className="btn btn-primary"
            style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}
            href={activeEntry.blobUrl}
            download={activeEntry.name.split('/').pop()}
          >
            <Download size={13} /> Extract
          </a>
        </div>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          {activeEntry.kind === '3d' && (
            <Model3DViewer url={activeEntry.blobUrl} fileName={activeEntry.name} />
          )}
          {activeEntry.kind === 'image' && (
            <img src={activeEntry.blobUrl} alt={activeEntry.name} />
          )}
          {activeEntry.kind === 'pdf' && (
            <iframe src={activeEntry.blobUrl} title={activeEntry.name} />
          )}
          {activeEntry.kind === 'video' && (
            <video src={activeEntry.blobUrl} controls style={{ maxWidth: '100%', maxHeight: '65vh' }} />
          )}
          {activeEntry.kind === 'audio' && (
            <audio src={activeEntry.blobUrl} controls style={{ width: '100%' }} />
          )}
          {activeEntry.kind === 'text' && <TextViewer url={activeEntry.blobUrl} />}
        </div>
      </div>
    );
  }

  const q = filter.trim().toLowerCase();
  const visible = entries.filter((e) => (q ? e.name.toLowerCase().includes(q) : true));
  const fileCount = entries.filter((e) => !e.dir).length;
  const totalUncompressed = entries.reduce((acc, e) => acc + (e.dir ? 0 : e.size), 0);

  return (
    <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 12, color: '#64748b' }}>
          {fileCount} files · {formatBytes(totalUncompressed)} uncompressed
        </span>
        <div className="drive-search" style={{ maxWidth: 260 }}>
          <Search size={14} />
          <input
            type="text"
            placeholder="Filter archive..."
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            style={{ height: 32, fontSize: 12, background: '#fff', border: '1px solid var(--border)' }}
          />
        </div>
      </div>

      <div
        style={{
          background: '#fff',
          border: '1px solid var(--border)',
          borderRadius: 8,
          maxHeight: 400,
          overflowY: 'auto',
        }}
      >
        {visible.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#64748b', fontSize: 13 }}>
            No matching files in archive.
          </div>
        ) : (
          visible.map((entry) => {
            const kind = entry.dir ? 'folder' : getPreviewKind(entry.name);
            return (
              <div
                key={entry.name}
                onClick={() => openZipEntry(entry)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '9px 14px',
                  borderBottom: '1px solid #f1f5f9',
                  cursor: entry.dir ? 'default' : 'pointer',
                  fontSize: 13,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                  {entry.dir ? (
                    <Folder size={16} color="#eab308" />
                  ) : kind === '3d' ? (
                    <Box size={16} color="#8b5cf6" />
                  ) : kind === 'image' ? (
                    <FileImage size={16} color="#4285F4" />
                  ) : kind === 'text' ? (
                    <FileCode size={16} color="#0ea5e9" />
                  ) : kind === 'pdf' ? (
                    <FileText size={16} color="#EA4335" />
                  ) : (
                    <FileIcon size={16} color="#64748b" />
                  )}
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      color: entry.dir ? '#64748b' : '#0f172a',
                    }}
                  >
                    {entry.name}
                  </span>
                </div>

                {!entry.dir && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                    <span style={{ fontSize: 12, color: '#64748b' }}>
                      {formatBytes(entry.size)}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: '3px 8px', fontSize: 11 }}
                      onClick={(e) => downloadZipEntry(entry, e)}
                      title="Extract file"
                    >
                      <Download size={12} />
                    </button>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default function FilePreviewModal({ file, onClose, onSaved }) {
  if (!file) return null;

  const previewUrl = api.getPreviewUrl(file.id, file.name, file.mime_type);
  const downloadUrl = api.getDownloadUrl(file.id, file.name);
  const kind = getPreviewKind(file.name, file.mime_type || '');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card preview-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 14, minWidth: 0 }}>
            {kind === 'zip' ? (
              <FileArchive size={18} color="#F59E0B" />
            ) : kind === '3d' ? (
              <Box size={18} color="#8b5cf6" />
            ) : kind === 'image' ? (
              <FileImage size={18} color="#4285F4" />
            ) : (
              <FileText size={18} color="#64748b" />
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {file.name}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <a
              className="btn btn-secondary"
              style={{ padding: '5px 10px', fontSize: 12, textDecoration: 'none' }}
              href={downloadUrl}
            >
              <Download size={13} /> Download
            </a>
            <button className="toast-close" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="preview-body">
          {kind === 'zip' ? (
            <ZipViewer url={previewUrl} />
          ) : kind === '3d' ? (
            <Model3DViewer url={previewUrl} fileName={file.name} />
          ) : kind === 'image' ? (
            /\.(heic|heif)$/i.test(file.name) ? (
              <HeicImagePreview url={previewUrl} thumbnailLink={file.thumbnail_link} alt={file.name} />
            ) : (
              <img src={previewUrl} alt={file.name} />
            )
          ) : kind === 'pdf' ? (
            <iframe src={previewUrl} title={file.name} />
          ) : kind === 'video' ? (
            <VideoPreview url={previewUrl} downloadUrl={downloadUrl} fileName={file.name} />
          ) : kind === 'audio' ? (
            <audio src={previewUrl} controls style={{ width: '100%', maxWidth: 480 }} />
          ) : kind === 'text' ? (
            <TextViewer url={previewUrl} fileId={file.id} onSaved={onSaved} />
          ) : kind === 'odt' ? (
            <OdtPreview url={previewUrl} />
          ) : (
            <div style={{ textAlign: 'center', color: '#64748b' }}>
              <p style={{ marginBottom: 14 }}>Preview not available for this file type.</p>
              <a className="btn btn-primary" style={{ textDecoration: 'none' }} href={downloadUrl}>
                <Download size={15} /> Download File
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

