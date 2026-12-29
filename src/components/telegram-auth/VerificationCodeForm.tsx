"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface VerificationCodeFormProps {
    /** Exact code length reported by Telegram. When unknown, 5–6 digits are accepted. */
    codeLength?: number
    onConfirm: (code: string) => void
    onCancel: () => void
}

const FALLBACK_MIN_LENGTH = 5
const FALLBACK_MAX_LENGTH = 6

export function VerificationCodeForm({ codeLength, onConfirm, onCancel }: VerificationCodeFormProps) {
    const [code, setCode] = useState("")
    const [error, setError] = useState("")

    const minLength = codeLength ?? FALLBACK_MIN_LENGTH
    const maxLength = codeLength ?? FALLBACK_MAX_LENGTH
    const lengthLabel = codeLength ? `${codeLength}-digit` : `${FALLBACK_MIN_LENGTH}–${FALLBACK_MAX_LENGTH} digit`

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault()
        if (!/^\d+$/.test(code) || code.length < minLength || code.length > maxLength) {
            setError(`Please enter a valid ${lengthLabel} verification code.`)
            return
        }
        onConfirm(code)
    }

    return (
        <form onSubmit={handleSubmit} className="space-y-4 pt-2">
            <div className="space-y-2">
                <Label htmlFor="code-input">Verification Code</Label>
                <Input
                    id="code-input"
                    type="text"
                    inputMode="numeric"
                    placeholder={`Enter the ${lengthLabel} code`}
                    maxLength={maxLength}
                    value={code}
                    onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, "").slice(0, maxLength)
                        setCode(val)
                        setError("")
                    }}
                    autoFocus
                    className={error ? "border-destructive focus-visible:ring-destructive" : ""}
                />
                {error && <p className="text-sm font-medium text-destructive">{error}</p>}
                <p className="text-xs text-muted-foreground">
                    Please enter the code you received from Telegram.
                </p>
            </div>
            <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={onCancel}>
                    Cancel
                </Button>
                <Button type="submit" className="bg-black hover:bg-black/90 text-white">
                    Verify
                </Button>
            </div>
        </form>
    )
}
