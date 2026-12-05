/** Chat notes the visitor sees from the system, in their language (English fallback). */
export type NoteKey = "handoff" | "quota" | "fallback" | "handback";

const NOTES: Record<string, Record<NoteKey, string>> = {
  en: {
    handoff: "I've asked someone from the team to join. They'll reply right here.",
    quota: "Let me connect you with the team. Someone will reply right here soon.",
    fallback: "Sorry, I can't answer that right now. I've passed your message to the team and someone will reply here soon.",
    handback: "You're chatting with our assistant again.",
  },
  es: {
    handoff: "He pedido a alguien del equipo que se una. Te responderá aquí mismo.",
    quota: "Te pongo en contacto con el equipo. Alguien te responderá aquí en breve.",
    fallback: "Lo siento, ahora mismo no puedo responder a eso. He pasado tu mensaje al equipo y alguien te responderá aquí en breve.",
    handback: "Vuelves a hablar con nuestro asistente.",
  },
  fr: {
    handoff: "J'ai demandé à quelqu'un de l'équipe de nous rejoindre. Il vous répondra ici.",
    quota: "Je vous mets en relation avec l'équipe. Quelqu'un vous répondra ici très bientôt.",
    fallback: "Désolé, je ne peux pas répondre pour le moment. J'ai transmis votre message à l'équipe et quelqu'un vous répondra ici bientôt.",
    handback: "Vous discutez à nouveau avec notre assistant.",
  },
  de: {
    handoff: "Ich habe jemanden aus dem Team dazugeholt. Die Antwort kommt direkt hier.",
    quota: "Ich verbinde Sie mit dem Team. Jemand antwortet Ihnen gleich hier.",
    fallback: "Das kann ich gerade leider nicht beantworten. Ich habe Ihre Nachricht an das Team weitergegeben, jemand antwortet bald hier.",
    handback: "Sie chatten wieder mit unserem Assistenten.",
  },
  pt: {
    handoff: "Pedi a alguém da equipe para entrar na conversa. A resposta virá aqui mesmo.",
    quota: "Vou colocar você em contato com a equipe. Alguém responderá aqui em breve.",
    fallback: "Desculpe, não consigo responder a isso agora. Passei sua mensagem para a equipe e alguém responderá aqui em breve.",
    handback: "Você está falando com nosso assistente novamente.",
  },
  it: {
    handoff: "Ho chiesto a qualcuno del team di unirsi. Ti risponderà qui.",
    quota: "Ti metto in contatto con il team. Qualcuno ti risponderà qui a breve.",
    fallback: "Mi dispiace, ora non posso rispondere. Ho passato il tuo messaggio al team e qualcuno ti risponderà qui a breve.",
    handback: "Stai di nuovo parlando con il nostro assistente.",
  },
  nl: {
    handoff: "Ik heb iemand van het team gevraagd mee te kijken. Je krijgt hier antwoord.",
    quota: "Ik breng je in contact met het team. Iemand reageert hier snel.",
    fallback: "Sorry, daar kan ik nu geen antwoord op geven. Ik heb je bericht doorgestuurd en iemand reageert hier snel.",
    handback: "Je chat weer met onze assistent.",
  },
  ru: {
    handoff: "Я позвал(а) сотрудника. Он ответит прямо здесь.",
    quota: "Соединяю вас с командой. Вам скоро ответят здесь.",
    fallback: "Извините, сейчас я не могу ответить. Я передал(а) ваше сообщение команде, вам скоро ответят здесь.",
    handback: "Вы снова общаетесь с нашим ассистентом.",
  },
  zh: {
    handoff: "我已请团队成员加入，他们会在这里回复您。",
    quota: "我来为您联系团队，很快会有人在这里回复您。",
    fallback: "抱歉，我现在无法回答这个问题。我已将您的消息转给团队，很快会有人在这里回复您。",
    handback: "您正在重新与我们的助手对话。",
  },
  ja: {
    handoff: "担当者に連絡しました。こちらで返信します。",
    quota: "担当チームにおつなぎします。まもなくこちらで返信します。",
    fallback: "申し訳ありません、今はお答えできません。メッセージをチームに伝えましたので、まもなくこちらで返信します。",
    handback: "アシスタントとのチャットに戻りました。",
  },
  ar: {
    handoff: "طلبت من أحد أعضاء الفريق الانضمام. سيرد عليك هنا.",
    quota: "سأوصلك بالفريق. سيرد عليك أحدهم هنا قريبًا.",
    fallback: "عذرًا، لا أستطيع الإجابة الآن. أرسلت رسالتك إلى الفريق وسيرد عليك أحدهم هنا قريبًا.",
    handback: "أنت تتحدث مع مساعدنا مرة أخرى.",
  },
};

export const systemNote = (key: NoteKey, lang: string | null | undefined) => (lang && NOTES[lang]?.[key]) || NOTES.en![key];
