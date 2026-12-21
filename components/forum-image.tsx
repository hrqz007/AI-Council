'use client';
import React, {useEffect, useId, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {externalImageLink, forumImageSource} from '../lib/markdown-images';

export type ForumImageProps = {src: string; alt: string; caption?: string; inline?: boolean; className?: string};

/** Shared by Markdown figures and existing image attachments. */
export default function ForumImage({src, alt, caption, inline=false, className=''}: ForumImageProps) {
  const source = forumImageSource(src);
  const [failed, setFailed] = useState(false), [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const label = caption || alt || '图片';
  useEffect(() => { setFailed(false); setOpen(false); }, [src]);
  useEffect(() => {
    if (!open || !dialog.current) return;
    const current = dialog.current;
    current.showModal();
    return () => { current.close(); trigger.current?.focus({preventScroll:true}); };
  }, [open]);
  if (!source) {
    const external = externalImageLink(src);
    return <span className="forum-image-unavailable">{external ? <><a href={external} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">查看外部图片：{label}</a><small>上传为本站附件后可直接显示在正文中。</small></> : <>图片地址不可用：{label}</>}</span>;
  }
  const Frame = inline ? 'span' : 'figure';
  const Caption = inline ? 'span' : 'figcaption';
  return <Frame className={'research-figure forum-image '+(inline?'forum-image-inline ':'')+className}>
    {failed ? <span className="forum-image-error" role="status">图片暂时无法显示。<a href={source} target="_blank" rel="noopener noreferrer">打开原图</a><button type="button" onClick={() => setFailed(false)}>重试加载</button></span> : <button type="button" className="forum-image-open" ref={trigger} aria-label={'放大图片：'+label} onClick={() => setOpen(true)}><img src={source} alt={alt || label} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/><span className="forum-image-hint" aria-hidden="true">点击放大</span></button>}
    {(caption || alt) && <Caption className="forum-image-caption">{caption ?? alt}</Caption>}
    {open && typeof document !== 'undefined' && createPortal(<dialog className="forum-image-dialog" ref={dialog} aria-labelledby={titleId} onCancel={() => setOpen(false)} onClose={() => setOpen(false)} onClick={event => {if (event.target === event.currentTarget) setOpen(false);}}><div className="forum-image-dialog-content"><header><strong id={titleId}>{label}</strong><div><a href={source.replace('?preview=1','')} download>下载原图</a><a href={source} target="_blank" rel="noopener noreferrer">新窗口打开</a><button type="button" autoFocus onClick={() => setOpen(false)} aria-label="关闭图片">关闭 ×</button></div></header><div className="forum-image-full"><img src={source} alt={alt || label} decoding="async" referrerPolicy="no-referrer"/></div><p>可滚动查看长图；按 Esc 关闭。</p></div></dialog>, document.body)}
  </Frame>;
}
