import { Body, Container, Text, Head, Preview } from '@react-email/components';

interface SupportMessageEmailProps {
  name: string;
  email: string;
  subject: string;
  message: string;
  companyName?: string;
  mailReply?: string;
}

export const SupportMessageEmail = ({
  name,
  email,
  subject,
  message,
  companyName = 'Company',
  mailReply = 'support@company.com',
}: SupportMessageEmailProps) => (
  <Body style={{ fontFamily: 'Arial, sans-serif', backgroundColor: '#f9f9f9', padding: '20px' }}>
    <Head />
    <Preview>New Support Message: {subject}</Preview>
    <Container style={{ backgroundColor: '#ffffff', padding: '20px', borderRadius: '8px' }}>
      <Text style={{ fontSize: '18px', fontWeight: 'bold' }}>
        New Support Message Submitted
      </Text>
      <Text>
        A new message has been received from <strong>{name}</strong> ({email}).
      </Text>
      <Text style={{ marginTop: '15px' }}>
        <strong>Subject:</strong> {subject}
      </Text>
      <Text style={{ marginTop: '10px' }}>
        <strong>Message:</strong><br />
        {message}
      </Text>
      <Text style={{ marginTop: '20px', fontSize: '12px', color: '#555' }}>
        This message was sent via {companyName} Support Portal. For any queries, contact <a href={`mailto:${mailReply}`}>{mailReply}</a>.
      </Text>
    </Container>
  </Body>
);
