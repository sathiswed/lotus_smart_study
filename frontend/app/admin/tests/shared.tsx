import { Pill } from "@/components/Ui";
import styles from "./tests.module.css";

export type TestSummary = { id: string; title: string; teacher_id: string; teacher_name: string; class_level: number; subject: string; chapter: string; total_marks: number; assigned_count: number; completed_count: number; status: string; created_at: string; published_at: string | null; instructions?: string };
export type Question = { id: string; order: number; text: string; type: string; marks: number; options: { id: string; text: string }[] | null; correct_option_id: string | null; reference_answer: string; chapter_label: string; topic_label: string | null;
  answer?: { id: string; selected_option_id: string | null; text_answer: string | null; images: { id: string; page_order: number; preview_url: string; media_type: string }[] } | null;
  evaluation?: { status: string; awarded_marks: string | number; feedback: string | null } | null;
};
export function QuestionView({ question, submission = false }: { question: Question; submission?: boolean }) {
  return <article className="card"><h3>Question {question.order} · {question.marks} marks</h3><Pill>{question.type}</Pill>
    <p className="muted">{question.chapter_label}{question.topic_label ? ` · ${question.topic_label}` : ""}</p>
    <p className={styles.text}>{question.text}</p>
    {question.options?.length ? <ul>{question.options.map(option => <li key={option.id}><strong>{option.id}.</strong> {option.text}</li>)}</ul> : null}
    <details><summary>Teacher reference answer</summary>{question.correct_option_id && <p>Correct option: {question.correct_option_id}</p>}<p className={styles.text}>{question.reference_answer}</p></details>
    {submission && <><h4>Student answer</h4>{question.answer ? <>
      {question.answer.selected_option_id && <p>Selected option: {question.answer.selected_option_id}</p>}
      {question.answer.text_answer && <p className={styles.text}>{question.answer.text_answer}</p>}
      {!question.answer.selected_option_id && !question.answer.text_answer && !question.answer.images.length && <p className="muted">Unanswered</p>}
      <div className={styles.images}>{question.answer.images.map(image => <a href={image.preview_url} key={image.id} target="_blank" rel="noopener noreferrer"><img src={image.preview_url} alt={`Notebook answer page ${image.page_order}`} loading="lazy" /><span>Open page {image.page_order}</span></a>)}</div>
    </> : <p className="muted">Unanswered</p>}
      <h4>Teacher evaluation</h4>{question.evaluation ? <><Pill>{question.evaluation.status}</Pill><p>{question.evaluation.awarded_marks} / {question.marks} marks</p><p className={styles.text}>{question.evaluation.feedback || "No question feedback."}</p></> : <p className="muted">Not evaluated</p>}
    </>}
  </article>;
}
