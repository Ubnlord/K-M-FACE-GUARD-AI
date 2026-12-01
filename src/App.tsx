import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertTriangle, ArrowRight, BadgeCheck, Check, ChevronRight, CircleHelp, FileImage, Fingerprint, History, ImagePlus, LoaderCircle, LockKeyhole, LogIn, LogOut, Radar, Shield, ShieldAlert, ShieldCheck, Trash2, Upload, UserRound, X } from 'lucide-react'
import type { FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { fingerprintImage, hashSimilarity, MAX_IMAGE_BYTES } from './lib/imageHash'
import type { ImageFingerprint } from './lib/imageHash'
import { analyseFaces } from './lib/faceAnalysis'
import type { FaceAnalysis } from './lib/faceAnalysis'
import { isSupabaseConfigured, supabase } from './lib/supabase'

type WebSearchResult = {
  id: string
  title: string
  sourceUrl: string
  imageUrl: string | null
  matchType: 'full' | 'partial' | 'visually_similar' | 'page'
  providerScore?: number
}

type CheckRow = {
  id: string
  image_name: string
  perceptual_hash: string
  mime_type: string
  file_size_bytes: number
  created_at: string
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
  }
  return btoa(binary)
}

const formatDate = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
const formatBytes = (bytes: number) => bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [authBusy, setAuthBusy] = useState(false)
  const [authMessage, setAuthMessage] = useState('')
  const [checks, setChecks] = useState<CheckRow[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState('')
  const [fingerprint, setFingerprint] = useState<ImageFingerprint | null>(null)
  const [faceAnalysis, setFaceAnalysis] = useState<FaceAnalysis | null>(null)
  const [webResults, setWebResults] = useState<WebSearchResult[]>([])
  const [webSearchComplete, setWebSearchComplete] = useState(false)
  const [webLabels, setWebLabels] = useState<string[]>([])
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [messageKind, setMessageKind] = useState<'error' | 'success' | 'info'>('info')
  const [activeTab, setActiveTab] = useState<'scanner' | 'history' | 'safety'>('scanner')
  const [showAuth, setShowAuth] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => setSession(nextSession))
    return () => listener.subscription.unsubscribe()
  }, [])

  async function loadChecks() {
    if (!supabase || !session) { setChecks([]); return }
    const { data, error } = await supabase.from('image_checks').select('id,image_name,perceptual_hash,mime_type,file_size_bytes,created_at').order('created_at', { ascending: false }).limit(100)
    if (error) { setMessage('Could not load your saved checks. Please try again.'); setMessageKind('error'); return }
    setChecks((data ?? []) as CheckRow[])
  }

  useEffect(() => { void loadChecks() }, [session?.user.id])

  useEffect(() => {
    if (!file) { setPreview(''); return }
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const matches = useMemo(() => {
    if (!fingerprint) return []
    return checks.map((item) => ({ ...item, similarity: hashSimilarity(fingerprint.hash, item.perceptual_hash) }))
      .filter((item) => item.similarity >= 80)
      .sort((a, b) => b.similarity - a.similarity)
  }, [checks, fingerprint])

  function chooseFile(next: File | undefined) {
    setMessage('')
    setFingerprint(null)
    setFaceAnalysis(null)
    setWebResults([])
    setWebSearchComplete(false)
    setWebLabels([])
    setFile(null)
    if (!next) return
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(next.type)) {
      setMessage('Unsupported format. Choose a JPEG, PNG or WebP image.')
      setMessageKind('error')
      return
    }
    if (next.size > MAX_IMAGE_BYTES) {
      setMessage('This image is larger than 5 MB. Choose a smaller file.')
      setMessageKind('error')
      return
    }
    setFile(next)
  }

  async function runCheck() {
    if (!file) return
    if (!session || !supabase) {
      setMessage('Please sign in before searching the public web.')
      setMessageKind('error')
      setShowAuth(true)
      return
    }
    if (!consent) {
      setMessage('Please confirm that you have permission to analyse this image.')
      setMessageKind('error')
      return
    }
    setBusy(true)
    setMessage('')
    try {
      const [result, faceResult] = await Promise.all([fingerprintImage(file), analyseFaces(file)])
      setFingerprint(result)
      setFaceAnalysis(faceResult)
      if (supabase && session) {
        const { error } = await supabase.from('image_checks').insert({
          user_id: session.user.id,
          image_name: file.name.slice(0, 180),
          perceptual_hash: result.hash,
          mime_type: file.type,
          file_size_bytes: file.size,
          consent_confirmed: true,
        })
        if (error) throw error
        await loadChecks()
      }
      const imageBase64 = await fileToBase64(file)
      const { data: searchData, error: searchError } = await supabase.functions.invoke('web-image-search', {
        body: { imageBase64, mimeType: file.type, consent: true },
      })
      if (searchError) throw searchError
      if (searchData?.error) throw new Error(searchData.error)
      setWebResults((searchData?.results ?? []) as WebSearchResult[])
      setWebSearchComplete(true)
      setWebLabels((searchData?.bestGuessLabels ?? []) as string[])
      setMessage('Image analysis completed and Google Web Detection returned its public-web references. Review each source independently.')
      setMessageKind('success')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The image could not be analysed. Please try again.')
      setMessageKind('error')
    } finally { setBusy(false) }
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    setAuthBusy(true)
    setAuthMessage('')
    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({ email, password })
        if (error) throw error
        setAuthMessage(data.session ? 'Your account is ready.' : 'Check your email to confirm your account, then sign in.')
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password })
        if (error) throw error
        setShowAuth(false)
      }
    } catch (error) {
      setAuthMessage(error instanceof Error ? error.message : 'Authentication failed. Please try again.')
    } finally { setAuthBusy(false) }
  }

  async function deleteCheck(id: string) {
    if (!supabase) return
    const { error } = await supabase.from('image_checks').delete().eq('id', id)
    if (error) { setMessage('Could not delete this record. Please try again.'); setMessageKind('error'); return }
    await loadChecks()
  }

  async function signOut() {
    if (!supabase) return
    await supabase.auth.signOut()
    setChecks([])
    setShowAuth(false)
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="K-M Face Guard AI home">
          <span className="brand-mark"><ShieldCheck size={23} /></span>
          <span><strong>K-M FACE GUARD</strong><small>AI IMAGE INTEGRITY</small></span>
        </a>
        <nav className="top-actions">
          <span className="privacy-pill"><span className="pulse-dot" /> PRIVATE BY DESIGN</span>
          {session ? <button className="user-chip" onClick={signOut}><UserRound size={16}/><span>{session.user.email}</span><LogOut size={15}/></button> :
            <button className="button button-quiet" onClick={() => setShowAuth(true)}><LogIn size={16}/> Sign in</button>}
        </nav>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span/> TRUST STARTS WITH EVIDENCE</div>
            <h1>Know where your<br/><em>images stand.</em></h1>
            <p>Search for publicly indexed pages and images that may match your photograph. Your image is sent securely to Google only after you give permission.</p>
            <div className="hero-proof"><span><LockKeyhole size={15}/> Secure provider request</span><span><Shield size={15}/> Consent required</span></div>
          </div>
          <div className="hero-visual" aria-hidden="true">
            <div className="orbit orbit-one"/><div className="orbit orbit-two"/>
            <div className="scan-core"><Fingerprint size={74} strokeWidth={1.15}/><span className="scan-line"/></div>
            <span className="orbit-tag tag-a"><ShieldCheck size={15}/> IMAGE CHECK</span>
            <span className="orbit-tag tag-b"><Activity size={15}/> LOCAL HASH</span>
            <span className="orbit-tag tag-c"><LockKeyhole size={15}/> PRIVATE</span>
          </div>
        </section>

        <section className="workspace">
          <aside className="sidebar">
            <div className="side-label">WORKSPACE</div>
            <button className={activeTab === 'scanner' ? 'side-link active' : 'side-link'} onClick={() => setActiveTab('scanner')}><Radar size={18}/> Image scanner <ChevronRight size={15}/></button>
            <button className={activeTab === 'history' ? 'side-link active' : 'side-link'} onClick={() => setActiveTab('history')}><History size={18}/> My history <ChevronRight size={15}/></button>
            <button className={activeTab === 'safety' ? 'side-link active' : 'side-link'} onClick={() => setActiveTab('safety')}><Shield size={18}/> Safety centre <ChevronRight size={15}/></button>
            <div className="sidebar-card"><div className="sidebar-icon"><LockKeyhole size={18}/></div><strong>Privacy first</strong><p>Your image is sent to Google Cloud Vision only after explicit consent. K-M does not store the original upload.</p></div>
            <div className="sidebar-foot"><span className="status-dot"/> {isSupabaseConfigured ? 'DATABASE CONFIGURED' : 'LOCAL DEMO MODE'}</div>
          </aside>

          <div className="content-area">
            {activeTab === 'scanner' && <>
              <div className="section-heading"><div><div className="eyebrow">IMAGE INTEGRITY TOOL</div><h2>Public-web image search</h2><p>Search Google's indexed web references for full, partial and visually similar image matches.</p></div><span className="step-count">01 <span>/ 03</span></span></div>
              {!isSupabaseConfigured && <div className="notice notice-warn"><AlertTriangle size={18}/><div><strong>Supabase setup required</strong><p>Sign-in and public-web search require your Supabase project URL and publishable key.</p></div></div>}
              {message && <div className={`notice notice-${messageKind}`} role="status"><span>{messageKind === 'error' ? <AlertTriangle size={18}/> : <Check size={18}/>}</span><p>{message}</p><button aria-label="Dismiss message" onClick={() => setMessage('')}><X size={16}/></button></div>}
              <div className="scanner-grid">
                <div className="panel upload-panel">
                  <div className="panel-title"><span className="panel-number">A</span><div><strong>Choose an image</strong><small>JPG, PNG or WEBP · up to 5 MB</small></div></div>
                  <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => chooseFile(event.target.files?.[0])}/>
                  <button className={file ? 'dropzone has-file' : 'dropzone'} onClick={() => inputRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); chooseFile(event.dataTransfer.files[0]) }}>
                    {preview ? <><img src={preview} alt="Selected image preview"/><span className="replace-overlay"><ImagePlus size={17}/> Replace image</span></> :
                      <span className="drop-content"><span className="upload-icon"><Upload size={23}/></span><strong>Drop your image here</strong><span>or browse files from your device</span><small>Maximum file size: 5 MB</small></span>}
                  </button>
                  {file && <div className="file-meta"><FileImage size={17}/><span>{file.name}<small>{formatBytes(file.size)}</small></span><button aria-label="Remove selected image" onClick={() => { setFile(null); setFingerprint(null); setFaceAnalysis(null); setWebResults([]); setWebSearchComplete(false); setWebLabels([]) }}><X size={16}/></button></div>}
                  <label className="consent-row"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)}/><span>I confirm I own this image or have permission to use it, and I explicitly consent to sending it to Google Cloud Vision for public-web image searching. The provider will process the image under its own terms.</span></label>
                  <button className="button button-primary scan-button" disabled={!file || !consent || busy} onClick={runCheck}>{busy ? <><LoaderCircle className="spin" size={17}/> Searching public web...</> : <><Radar size={17}/> Search public web <ArrowRight size={17}/></>}</button>
                </div>
                <div className="panel result-panel">
                  <div className="panel-title"><span className="panel-number">B</span><div><strong>Search results</strong><small>Public-web image references and personal history</small></div></div>
                  {!fingerprint ? <div className="empty-result"><div className="empty-art"><Fingerprint size={43}/><span/></div><strong>Waiting for an image</strong><p>Your result will appear here after you run an analysis.</p><div className="result-checks"><span><Check size={14}/> File validation</span><span><Check size={14}/> Perceptual hash</span><span><Check size={14}/> Private comparison</span></div></div> :
                    <div className="result-content"><div className="result-success"><span><ShieldCheck size={23}/></span><div><strong>Public-web search completed</strong><small>Image transmitted to Google Cloud Vision with your consent</small></div></div><div className="face-analysis-card"><div className="face-analysis-heading"><strong>AI face detection</strong><span>{faceAnalysis?.faces.length ?? 0} detected</span></div>{faceAnalysis?.annotatedPreview && <img className="face-analysis-preview" src={faceAnalysis.annotatedPreview} alt="Local face detection preview with detected face boxes"/>}<p>{faceAnalysis?.faces.length ? 'Face regions are outlined. Detection confidence is a computer-vision estimate, not identity verification.' : 'No face was confidently detected. Try a clear, front-facing image with the face well lit and unobstructed.'}</p>{faceAnalysis?.faces.map((face, index) => <div className="face-detection-row" key={index}><span>Face {index + 1}</span><strong>{Math.round(face.score * 100)}% detection confidence</strong></div>)}</div><div className="metric-grid"><div><small>IMAGE WIDTH</small><strong>{fingerprint.width}px</strong></div><div><small>IMAGE HEIGHT</small><strong>{fingerprint.height}px</strong></div></div><div className="hash-box"><small>64-BIT PERCEPTUAL FINGERPRINT</small><code>{fingerprint.hash}</code></div><div className="match-summary"><strong>{matches.length ? `${matches.length} possible similar item(s)` : 'No close matches in your saved history'}</strong><p>{matches.length ? 'Review these personal-history comparisons. Similarity is not proof of identity or misuse.' : 'No close match was found in your saved personal history.'}</p></div>{matches.slice(0, 3).map(match => <div className="match-row" key={match.id}><span><FileImage size={16}/></span><div><strong>{match.image_name}</strong><small>{formatDate(match.created_at)}</small></div><b>{match.similarity}%</b></div>)}
                      <div className="web-search-results">
                        <div className="web-results-heading"><strong>Public-web search results</strong><span>{webResults.length} references</span></div>
                        {webLabels.length > 0 && <p className="web-labels">Provider labels: {webLabels.join(' · ')}</p>}
                        {!webSearchComplete ? <p className="web-empty">Public-web results will appear here after a successful provider search.</p> : webResults.length === 0 ? <p className="web-empty">The provider did not return matching public pages or image references for this photograph.</p> : webResults.map((item) => <article className="web-result-card" key={item.id}>
                          {item.imageUrl && <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><img src={item.imageUrl} alt="Search result preview" loading="lazy" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = 'none' }}/></a>}
                          <div className="web-result-copy"><span className={'match-type match-' + item.matchType}>{item.matchType.replace('_', ' ')}</span><strong>{item.title}</strong>{typeof item.providerScore === 'number' && <small className="provider-score">Provider relevance score: {item.providerScore.toFixed(2)}</small>}<a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open source page <ArrowRight size={13}/></a></div>
                        </article>)}
                        <p className="web-results-note">These are Google's indexed references, not a complete search of the internet. A match does not establish identity, ownership, impersonation or wrongdoing.</p>
                      </div></div>}
                </div>
              </div>
              <div className="disclaimer"><CircleHelp size={17}/><p><strong>Know what this search means.</strong> Google Web Detection searches its indexed web references for matching or visually similar images. It is not a face-identity search, does not cover every public website and cannot establish identity or wrongdoing.</p></div>
            </>}

            {activeTab === 'history' && <div className="panel history-panel"><div className="section-heading compact"><div><div className="eyebrow">YOUR PRIVATE RECORDS</div><h2>Analysis history</h2><p>Only fingerprints saved to your signed-in account appear here.</p></div></div>{!session ? <div className="empty-history"><History size={36}/><strong>Sign in to view your history</strong><p>Your checks are not saved to a cloud account in local-only mode.</p><button className="button button-primary" onClick={() => setShowAuth(true)}>Sign in or create account</button></div> : checks.length === 0 ? <div className="empty-history"><History size={36}/><strong>No saved checks yet</strong><p>Run an image check to add its fingerprint to your private history.</p></div> : <div className="history-list">{checks.map(item => <div className="history-item" key={item.id}><span className="history-icon"><FileImage size={19}/></span><div><strong>{item.image_name}</strong><small>{formatDate(item.created_at)} · {formatBytes(item.file_size_bytes)}</small><code>{item.perceptual_hash}</code></div><button aria-label={`Delete ${item.image_name}`} onClick={() => void deleteCheck(item.id)}><Trash2 size={17}/></button></div>)}</div>}</div>}

            {activeTab === 'safety' && <div className="panel safety-panel"><div className="eyebrow">RESPONSIBLE USE</div><h2>Safety & limitations</h2><p className="safety-intro">K-M FACE GUARD AI is designed to help people review image reuse while respecting privacy and avoiding unsupported identity claims.</p><div className="safety-item"><span><LockKeyhole/></span><div><strong>Explicit provider consent</strong><p>The selected image is transmitted to Google Cloud Vision only after you tick the consent box and start a search. K-M does not store the original uploaded photograph, but Google processes the image under its own terms.</p></div></div><div className="safety-item"><span><Fingerprint/></span><div><strong>What web search can tell you</strong><p>Google Web Detection can return full, partial and visually similar image references and pages. Its results are limited to the provider's index and cannot reliably establish a person's identity.</p></div></div><div className="safety-item"><span><ShieldAlert/></span><div><strong>No automatic fraud verdicts</strong><p>A reused image can have legitimate explanations. Verify context independently and do not accuse or report someone based only on a similarity score.</p></div></div><div className="safety-item"><span><BadgeCheck/></span><div><strong>Use images responsibly</strong><p>Only analyse images you own or have permission to use. Respect privacy, applicable law and platform terms.</p></div></div></div>}
          </div>
        </section>
      </main>

      <footer><span>© 2026 K-M FACE GUARD AI</span><span><LockKeyhole size={13}/> PRIVACY-LED IMAGE CHECKING</span><span>BUILT FOR RESPONSIBLE USE</span></footer>

      {showAuth && <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAuth(false) }}><div className="auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title"><button className="modal-close" onClick={() => setShowAuth(false)} aria-label="Close"><X/></button><div className="auth-mark"><ShieldCheck size={28}/></div><div className="eyebrow">YOUR PRIVATE WORKSPACE</div><h2 id="auth-title">{authMode === 'signin' ? 'Welcome back' : 'Create your account'}</h2><p>Sign in to access your private image history and the public-web search service.</p><form onSubmit={authenticate}><label>Email address<input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com"/></label><label>Password<input type="password" minLength={8} autoComplete={authMode === 'signin' ? 'current-password' : 'new-password'} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters"/></label>{authMessage && <div className="auth-message" role="status">{authMessage}</div>}<button className="button button-primary" disabled={authBusy}>{authBusy ? <LoaderCircle className="spin"/> : authMode === 'signin' ? 'Sign in' : 'Create account'} <ArrowRight size={17}/></button></form><button className="auth-switch" onClick={() => { setAuthMode(authMode === 'signin' ? 'signup' : 'signin'); setAuthMessage('') }}>{authMode === 'signin' ? 'New here? Create an account' : 'Already registered? Sign in'}</button></div></div>}
    </div>
  )
}
