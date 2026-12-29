"use client"

import { useGlobalModal } from "@/store/global-modal"
import { PhoneNumberForm } from "@/components/telegram-auth/PhoneNumberForm"
import { VerificationCodeForm } from "@/components/telegram-auth/VerificationCodeForm"
import { PasswordForm } from "@/components/telegram-auth/PasswordForm"

export class AuthCancelledError extends Error {
    constructor(message = "Input cancelled") {
        super(message)
        this.name = "AuthCancelledError"
    }
}

const getAuthInput = <T,>(params: {
    title: string
    render: (resolve: (value: T) => void, reject: (reason?: any) => void) => React.ReactNode
}): Promise<T> => {
    const { openModal, closeModal } = useGlobalModal.getState()

    return new Promise((resolve, reject) => {
        let settled = false

        const settle = (fn: () => void) => {
            if (settled) return
            settled = true
            fn()
        }

        openModal({
            title: params.title,
            forceDialog: true,
            onClose: () => settle(() => reject(new AuthCancelledError("Input cancelled"))),
            content: params.render(
                (value: T) => {
                    settle(() => {
                        useGlobalModal.setState({ onClose: undefined })
                        closeModal()
                        resolve(value)
                    })
                },
                (reason) => {
                    settle(() => {
                        useGlobalModal.setState({ onClose: undefined })
                        closeModal()
                        reject(reason || new AuthCancelledError("Input cancelled"))
                    })
                }
            )
        })
    })
}

export async function getPhoneNumber(): Promise<string> {
    return getAuthInput<string>({
        title: "Enter your phone number",
        render: (resolve, reject) => (
            <PhoneNumberForm 
                onConfirm={resolve} 
                onCancel={() => reject(new AuthCancelledError("Phone number entry cancelled"))} 
            />
        )
    })
}

export async function getCode(codeLength?: number): Promise<string> {
    return getAuthInput<string>({
        title: "Enter the verification code",
        render: (resolve, reject) => (
            <VerificationCodeForm 
                codeLength={codeLength}
                onConfirm={resolve} 
                onCancel={() => reject(new AuthCancelledError("Verification code entry cancelled"))} 
            />
        )
    })
}

export async function getPassword(): Promise<string> {
    return getAuthInput<string>({
        title: "Enter Your Password",
        render: (resolve, reject) => (
            <PasswordForm 
                onConfirm={resolve} 
                onCancel={() => reject(new AuthCancelledError("Password entry cancelled"))} 
            />
        )
    })
}
