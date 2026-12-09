'use client';
import { withTelegramConnection } from '@/lib/telegramMutex';
import Message from '@/lib/types';
import { getMessage } from '@/lib/utils';
import { streamMedia } from '@/lib/video-stream';
import { useGlobalStore } from '@/store/global-store';
import { useEffect, useRef } from 'react';


export default function GlobalAudioPlayer() {
    const audioRef = useRef<HTMLAudioElement>(null);
    const blobURLRef = useRef<string | null>(null);

    const setAudioRef = useGlobalStore((s) => s.setAudioRef);
    const audioPlayer = useGlobalStore((s) => s.audioPlayer);
    const updateAudioPlayer = useGlobalStore((s) => s.updateAudioPlayer);
    const user = useGlobalStore((s) => s.user);
    const client = useGlobalStore(s => s.client);
    const setAbortController = useGlobalStore(s => s.setAbortController);

    useEffect(() => {
        setAudioRef(audioRef);
    }, [setAudioRef]);

    useEffect(() => {
        const fileId = audioPlayer?.fileTelegramId;
        const currentFileId = audioRef.current?.id;

        if (!fileId || (currentFileId && fileId === currentFileId)) {
            return
        }
        if (!user) return;

        if (blobURLRef.current) {
            URL.revokeObjectURL(blobURLRef.current);
            blobURLRef.current = null;
        }

        if (audioRef.current) {
            audioRef.current.id = fileId;
        }

        const startStream = async () => {
            useGlobalStore.getState().abortController?.abort();
            const newAbortController = new AbortController();
            setAbortController(newAbortController);

            try {
                if (!client) {
                    return;
                };
                updateAudioPlayer({ isLoading: true, error: null });
                const message = await withTelegramConnection(client, (tgClient) =>
                    getMessage({
                        client: tgClient,
                        messageId: fileId,
                        user: user,
                    })
                );
                if (newAbortController.signal.aborted) return;
                if (!message) throw new Error('Message not found');

                const duration = (message as any)?.document?.attributes?.find(
                    (a: any) => a.className === 'DocumentAttributeAudio'
                )?.duration as number | undefined;

                const mimeType = audioPlayer?.fileData?.mimeType || '';
                const isMp4Audio = mimeType.includes('mp4') || mimeType.includes('m4a');
                const canUseMse =
                    typeof MediaSource !== 'undefined' &&
                    (isMp4Audio || (Boolean(mimeType) && MediaSource.isTypeSupported(mimeType)));

                const attachAudioListeners = () => {
                    if (!audioRef.current) return;
                    audioRef.current.onwaiting = () => {
                        updateAudioPlayer({ isLoading: true });
                    };
                    audioRef.current.onplaying = () => {
                        updateAudioPlayer({ isLoading: false });
                    };
                    audioRef.current.oncanplay = () => {
                        updateAudioPlayer({ isLoading: false });
                    };
                    audioRef.current.onerror = () => {
                        updateAudioPlayer({
                            isLoading: false,
                            error: new Error(`Cannot play audio format: ${mimeType || 'unknown'}`)
                        });
                    };
                };

                if (!canUseMse) {
                    updateAudioPlayer({
                        isLoading: false,
                        error: new Error(
                            `Your browser does not support streaming ${mimeType || 'this audio format'}. Please try a different browser (e.g. Chrome or Edge).`
                        )
                    });
                    return;
                }

                const mediaSource = new MediaSource();
                const url = URL.createObjectURL(mediaSource);
                blobURLRef.current = url;

                if (audioRef.current) {
                    attachAudioListeners();
                    audioRef.current.src = url;
                    audioRef.current.load();
                }
                updateAudioPlayer({ blobURL: url, duration: duration ?? 0 });
                void streamMedia({
                    client: client,
                    media: message as Message['media'],
                    mimeType,
                    mediaSource,
                    signal: newAbortController.signal
                }, (err) => {
                    updateAudioPlayer({ isLoading: false, error: err });
                }).catch((err) => {
                    if (err instanceof DOMException && err.name === 'AbortError') return;
                    console.error('[GlobalAudioPlayer] stream error:', err);
                    updateAudioPlayer({ isLoading: false, error: err });
                });
            } catch (err) {
                if (newAbortController.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
                    return;
                }
                console.error('[GlobalAudioPlayer] stream error:', err);
                updateAudioPlayer({ isLoading: false, error: err });
            }
        };

        startStream();
    }, [audioPlayer?.fileTelegramId, user?.id]);

    const handleLoadedMetadata = () => {
        const el = audioRef.current;
        if (!el) return;
        if (Number.isFinite(el.duration) && el.duration > 0 && !audioPlayer?.duration) {
            updateAudioPlayer({ duration: el.duration });
        }
        el.play().catch(() => { });
    };

    const handleEnded = () => {
        if (audioRef.current) audioRef.current.currentTime = 0;
    };

    return (
        <audio
            ref={audioRef}
            onLoadedMetadata={handleLoadedMetadata}
            onEnded={handleEnded}
            style={{ display: 'none' }}
        />
    );
}
