import * as React from "react";
import {
  Html,
  Head,
  Preview,
  Body,
  Container,
  Section,
  Text,
  Img,
  Hr,
} from "@react-email/components";

interface SupportTicketEmailProps {
  name: string;
  email: string;
  subject: string;
  category: string;
  priority: string;
  description: string;
  companyName: string;
  companyLogo?: string;
  mailReply: string;
  attachments?: string[];
}

export function SupportTicketEmail({
  name,
  email,
  subject,
  category,
  priority,
  description,
  companyName,
  companyLogo,
  mailReply,
  attachments,
}: SupportTicketEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>New Support Ticket – {subject}</Preview>

     <Body style={styles.body}>
  <Container style={styles.outerContainer}>
    <Container style={styles.container}>

      {/* Header */}
      <Section style={{ ...styles.header, paddingBottom: '20px' }}>
        {companyLogo && (
          <Img src={companyLogo} alt={`${companyName} Logo`} style={{ width: '150px', height: 'auto', marginBottom: '10px' }} />
        )}
        <Text style={{ fontSize: '20px', fontWeight: 600, marginBottom: '5px' }}>{companyName} Support</Text>
        <Text style={{ fontSize: '14px', color: '#555' }}>
          A new support request has been submitted via the {companyName} Support Portal.
        </Text>
        <Hr style={{ borderColor: '#e0e0e0', margin: '15px 0' }} />
      </Section>

      {/* Ticket Summary */}
      <Section style={{ backgroundColor: '#f9f9f9', padding: '15px', borderRadius: '6px', border: '1px solid #ddd', marginBottom: '20px' }}>
        <Text style={{ fontWeight: 600, marginBottom: '10px' }}>Ticket Information</Text>
        <Text><strong>Requester Name:</strong> {name}</Text>
        <Text><strong>Requester Email:</strong> {email}</Text>
        <Text><strong>Subject:</strong> {subject}</Text>
        <Text><strong>Category:</strong> {category}</Text>
        <Text><strong>Priority:</strong> {priority.toUpperCase()}</Text>
      </Section>

      {/* Description */}
      <Section style={{ marginBottom: '20px' }}>
        <Text style={{ fontWeight: 600, marginBottom: '5px' }}>Issue Description</Text>
        <Text style={{ lineHeight: 1.5, color: '#333' }}>
          The requester has provided the following details regarding the issue:
          <br /><br />
          {description}
        </Text>
      </Section>
      {/* Attachments */}
      {attachments && attachments.length > 0 && (
        <Section style={{ marginBottom: '20px' }}>
          <Text style={{ fontWeight: 600, marginBottom: '5px' }}>Attachments</Text>
          {attachments.map((filePath, idx) => {
            // Normalize backslashes to forward slashes
            const normalizedPath = filePath.replace(/\\/g, "/");

            // Extract just the filename
            const fileName = normalizedPath.split("/").pop();

            // Optionally, create a friendly name (remove timestamp prefix)
            const friendlyName = fileName?.replace(/^attachment-\d+-/, "") || fileName;

            return (
              <Text key={idx}>
                <a
                  href={`${process.env.HRMS_API_URL}/${normalizedPath}`} // Public URL
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ color: '#1a73e8' }}
                >
                  {friendlyName}
                </a>
              </Text>
            );
          })}
        </Section>
      )}

      {/* Footer */}
      <Section style={{ fontSize: '13px', color: '#555', borderTop: '1px solid #eee', paddingTop: '15px' }}>
        <Text style={{ marginBottom: '5px' }}>
          Please address this ticket promptly. You may contact the requester directly at <a href={`mailto:${email}`} style={{ color: '#1a73e8' }}>{email}</a>.
        </Text>
        <Text style={{ marginBottom: '5px' }}>
          This ticket was submitted via the {companyName} Support Portal.
        </Text>
        <Text>
          For internal queries or assistance, contact the support team at <a href={`mailto:${mailReply}`} style={{ color: '#1a73e8' }}>{mailReply}</a>.
        </Text>
      </Section>

    </Container>
  </Container>
</Body>
    </Html>
  );
}

/* Priority Color */
const getPriorityStyle = (priority: string) => {
  switch (priority) {
    case "urgent":
      return { color: "#dc2626", fontWeight: "bold" };
    case "high":
      return { color: "#ea580c", fontWeight: "bold" };
    case "medium":
      return { color: "#ca8a04", fontWeight: "bold" };
    default:
      return { color: "#16a34a", fontWeight: "bold" };
  }
};

const styles: Record<string, React.CSSProperties> = {
  body: {
    backgroundColor: "#f9f9f9",
    fontFamily: "Arial, sans-serif",
    padding: "20px",
  },
  outerContainer: {
    display: "flex",
    justifyContent: "center",
    alignItems: "center",
    minHeight: "100vh",
    padding: "40px 0",
  },
  container: {
    maxWidth: "650px",
    backgroundColor: "#ffffff",
    padding: "40px 20px",
    borderRadius: "10px",
    boxShadow: "0 6px 12px rgba(0, 0, 0, 0.1)",
  },
  header: { textAlign: "center", paddingBottom: "15px" },
  logo: { width: "120px", marginBottom: "10px" },
  companyName: { fontSize: "22px", fontWeight: "bold", color: "#333" },
  divider: { borderTop: "1px solid #ddd", margin: "15px 0" },

  section: { textAlign: "center", padding: "10px 0" },
  title: { fontSize: "20px", fontWeight: "bold", color: "#111" },
  subText: { fontSize: "14px", color: "#555" },

  detailsBox: {
    backgroundColor: "#f8fafc",
    padding: "15px",
    borderRadius: "8px",
    marginTop: "15px",
    fontSize: "14px",
    color: "#333",
  },

  descriptionBox: {
    marginTop: "20px",
    padding: "15px",
    backgroundColor: "#fff",
    border: "1px solid #e5e7eb",
    borderRadius: "8px",
  },

  descTitle: {
    fontWeight: "bold",
    marginBottom: "8px",
    color: "#111",
  },

  description: {
    fontSize: "14px",
    color: "#444",
    whiteSpace: "pre-wrap",
  },

  footerSection: { textAlign: "center", marginTop: "25px" },
  support: { fontSize: "14px", color: "#555" },
  disclaimer: { fontSize: "12px", color: "#888", marginTop: "6px" },
  link: { color: "#2563eb", textDecoration: "none" },
};
